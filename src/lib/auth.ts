import { cache } from "react";
import { cookies, headers } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@/lib/prisma";

const SECRET = new TextEncoder().encode(
  process.env.AUTH_SECRET || "kasku-dev-secret-change-in-production-2026"
);
const COOKIE_NAME = "kasku_session";

export interface SessionPayload {
  userId: string;
  companyId: string;
  email: string;
  name: string;
  // Versi sesi (User.sessionVersion) saat token dibuat. Token lama yang
  // belum membawa field ini dianggap versi 0 — sama dengan nilai awal
  // semua akun — jadi tidak ada yang mendadak terlempar saat deploy.
  sv?: number;
}

export async function createSessionToken(payload: SessionPayload) {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(SECRET);
}

export async function readSessionCookie(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, SECRET);
    return {
      userId: String(payload.userId),
      companyId: String(payload.companyId),
      email: String(payload.email),
      name: String(payload.name),
      sv: typeof payload.sv === "number" ? payload.sv : 0,
    };
  } catch {
    return null;
  }
}

// Sesi terotentikasi + keanggotaan perusahaan, diambil SEKALI di
// getSession: roleName/permissions/isActive ikut dibaca dari query
// companyUser yang sudah ada, supaya route tidak mengulang
// companyUser.findUnique hanya untuk cek role (dedup P1-5).
// permissions adalah JSON string seperti di Role.permissions.
export interface AuthSession extends SessionPayload {
  roleName: string;
  permissions: string;
  isActive: boolean;
}

// Hemat D1 (2026-12-21): getSession dipanggil dari 100+ tempat dan
// setiap panggilan dulu = 2 query D1 (companyUser+role, lalu user
// untuk sessionVersion) TANPA dedupe — satu render halaman/API yang
// memanggilnya beberapa kali membayar berkali-kali. Sekarang:
// 1. cache() React: dedupe per request (render/route yang sama
//    berbagi satu hasil).
// 2. Satu query JOIN CompanyUser+Role+User menggantikan dua query
//    Prisma terpisah. Perilaku identik: membership tidak ada /
//    isActive false -> null; sessionVersion token != DB (logout-all
//    dari perangkat lain) -> null.
export const getSession = cache(async (): Promise<AuthSession | null> => {
  const session = await readSessionCookie();
  if (!session) return null;

  const rows = await prisma.$queryRawUnsafe<
    Array<{
      isActive: number | boolean;
      roleName: string;
      permissions: string;
      sessionVersion: number;
    }>
  >(
    `SELECT cu."isActive" AS "isActive", r."name" AS "roleName",
            r."permissions" AS "permissions", u."sessionVersion" AS "sessionVersion"
     FROM "CompanyUser" cu
     JOIN "Role" r ON r."id" = cu."roleId"
     JOIN "User" u ON u."id" = cu."userId"
     WHERE cu."companyId" = ? AND cu."userId" = ?
     LIMIT 1`,
    session.companyId,
    session.userId
  );
  const membership = rows[0];
  if (!membership || !membership.isActive) return null;
  if ((session.sv ?? 0) !== Number(membership.sessionVersion)) return null;

  return {
    ...session,
    roleName: membership.roleName,
    permissions: membership.permissions,
    isActive: Boolean(membership.isActive),
  };
});

export async function setSessionCookie(payload: SessionPayload) {
  const token = await createSessionToken(payload);
  const cookieStore = await cookies();
  const hdrs = await headers();
  const proto = hdrs.get("x-forwarded-proto") || "";
  const isHttps = proto.includes("https");

  cookieStore.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: isHttps ? "none" : "lax",
    secure: isHttps,
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
}

export async function clearSessionCookie() {
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE_NAME);
}
