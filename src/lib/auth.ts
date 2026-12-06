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

export async function getSession(): Promise<AuthSession | null> {
  const session = await readSessionCookie();
  if (!session) return null;

  const membership = await prisma.companyUser.findUnique({
    where: { companyId_userId: { companyId: session.companyId, userId: session.userId } },
    select: { isActive: true, role: { select: { name: true, permissions: true } } },
  });
  if (!membership?.isActive) return null;

  // Logout semua sesi: bila versi token tidak sama dengan versi di DB,
  // pemilik akun sudah logout-all dari perangkat lain — sesi ini mati.
  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { sessionVersion: true },
  });
  if (!user || (session.sv ?? 0) !== user.sessionVersion) return null;

  return {
    ...session,
    roleName: membership.role.name,
    permissions: membership.role.permissions,
    isActive: membership.isActive,
  };
}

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
