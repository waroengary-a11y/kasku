import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { DEFAULT_EMPLOYEE_PERMISSIONS, parseEmployeeSalesChannels, parsePermissionMap } from "@/lib/permissions";
import { CHANNEL_IDS } from "@/lib/channel-settings";

async function getOwnerMembership(companyId: string, userId: string) {
  return prisma.companyUser.findUnique({
    where: { companyId_userId: { companyId, userId } },
    include: { role: { select: { name: true } } },
  });
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });
  const owner = await getOwnerMembership(session.companyId, session.userId);
  if (!owner?.isActive || owner.role.name !== "Owner") {
    return NextResponse.json({ error: "Hanya owner yang dapat mengelola karyawan." }, { status: 403 });
  }

  const employees = await prisma.companyUser.findMany({
    where: { companyId: session.companyId, role: { name: { startsWith: "Karyawan" } } },
    include: { user: { select: { id: true, name: true, email: true, createdAt: true } }, role: { select: { name: true, permissions: true } } },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({ employees: employees.map(({ id, isActive, createdAt, user, role }) => ({
    membershipId: id,
    isActive,
    createdAt: createdAt.toISOString(),
    user,
    roleName: role.name,
    permissions: { ...DEFAULT_EMPLOYEE_PERMISSIONS, ...parsePermissionMap(role.permissions) },
    salesChannels: parseEmployeeSalesChannels(role.permissions),
  })) });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });
  const owner = await getOwnerMembership(session.companyId, session.userId);
  if (!owner?.isActive || owner.role.name !== "Owner") {
    return NextResponse.json({ error: "Hanya owner yang dapat membuat akun karyawan." }, { status: 403 });
  }

  try {
    const body = await req.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.toLowerCase().trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!name || name.length > 100 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Nama dan email yang valid wajib diisi." }, { status: 400 });
    }
    if (password.length < 8 || new TextEncoder().encode(password).length > 72) {
      return NextResponse.json({ error: "Kata sandi awal harus 8–72 byte." }, { status: 400 });
    }
    if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
      return NextResponse.json({ error: "Email sudah dipakai akun lain. Gunakan email berbeda." }, { status: 409 });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.user.create({ data: { name, email, passwordHash } });
    try {
      const role = await prisma.role.upsert({
        where: { companyId_name: { companyId: session.companyId, name: `Karyawan:${user.id}` } },
        update: {},
        create: {
          companyId: session.companyId,
          name: `Karyawan:${user.id}`,
          permissions: JSON.stringify({ ...DEFAULT_EMPLOYEE_PERMISSIONS, salesChannels: CHANNEL_IDS }),
        },
      });
      const membership = await prisma.companyUser.create({ data: { companyId: session.companyId, userId: user.id, roleId: role.id } });
      return NextResponse.json({ employee: {
        membershipId: membership.id,
        isActive: membership.isActive,
        createdAt: membership.createdAt.toISOString(),
        user: { id: user.id, name: user.name, email: user.email },
        roleName: role.name,
        permissions: DEFAULT_EMPLOYEE_PERMISSIONS,
        salesChannels: CHANNEL_IDS,
      } }, { status: 201 });
    } catch (error) {
      // D1 doesn't support interactive Prisma transactions; remove the orphaned login if membership creation fails.
      await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    console.error("Create employee error:", error);
    return NextResponse.json({ error: "Gagal membuat akun karyawan." }, { status: 500 });
  }
}
