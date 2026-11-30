import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { EMPLOYEE_PAGE_PERMISSIONS } from "@/lib/permissions";
import { CHANNEL_IDS, type ChannelId } from "@/lib/channel-settings";

export async function PATCH(req: Request, context: RouteContext<"/api/employees/[membershipId]">) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });
  const owner = await prisma.companyUser.findUnique({
    where: { companyId_userId: { companyId: session.companyId, userId: session.userId } },
    include: { role: { select: { name: true } } },
  });
  if (!owner?.isActive || owner.role.name !== "Owner") {
    return NextResponse.json({ error: "Hanya owner yang dapat mengelola karyawan." }, { status: 403 });
  }

  const { membershipId } = await context.params;
  const body = await req.json();
  if (body.isActive !== undefined && typeof body.isActive !== "boolean") {
    return NextResponse.json({ error: "Status akun tidak valid." }, { status: 400 });
  }
  const employee = await prisma.companyUser.findFirst({
    where: { id: membershipId, companyId: session.companyId, role: { name: { startsWith: "Karyawan" } } },
    include: { role: { select: { name: true } } },
  });
  if (!employee) return NextResponse.json({ error: "Akun karyawan tidak ditemukan." }, { status: 404 });

  let roleId: string | undefined;
  if (body.permissions !== undefined) {
    if (!body.permissions || typeof body.permissions !== "object" || Array.isArray(body.permissions)) {
      return NextResponse.json({ error: "Pengaturan akses tidak valid." }, { status: 400 });
    }
    const permissions: Record<string, unknown> = body.permissions;
    const salesChannels: unknown = body.salesChannels;
    const valid = EMPLOYEE_PAGE_PERMISSIONS.every(({ key }) => typeof permissions[key] === "boolean");
    if (!Array.isArray(salesChannels) || salesChannels.some((channel) => !CHANNEL_IDS.includes(channel as ChannelId))) {
      return NextResponse.json({ error: "Pilih channel penjualan yang valid." }, { status: 400 });
    }
    if (!valid || !EMPLOYEE_PAGE_PERMISSIONS.some(({ key }) => permissions[key] === true)) {
      return NextResponse.json({ error: "Pilih minimal satu halaman yang boleh diakses." }, { status: 400 });
    }
    if (permissions.pos === true && salesChannels.length === 0) {
      return NextResponse.json({ error: "Pilih minimal satu channel penjualan untuk akses Kasir POS." }, { status: 400 });
    }
    const roleName = employee.role.name.startsWith("Karyawan:")
      ? employee.role.name
      : `Karyawan:${employee.id}`;
    const role = await prisma.role.upsert({
      where: { companyId_name: { companyId: session.companyId, name: roleName } },
      update: { permissions: JSON.stringify({ ...permissions, salesChannels }) },
      create: { companyId: session.companyId, name: roleName, permissions: JSON.stringify({ ...permissions, salesChannels }) },
    });
    roleId = role.id;
  }

  const updated = await prisma.companyUser.update({
    where: { id: employee.id },
    data: {
      ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
      ...(roleId ? { roleId } : {}),
    },
  });
  return NextResponse.json({ ok: true, isActive: updated.isActive });
}
