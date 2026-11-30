import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { EMPLOYEE_PAGE_PERMISSIONS, type PermissionMap } from "@/lib/permissions";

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
    const valid = EMPLOYEE_PAGE_PERMISSIONS.every(({ key }) => typeof permissions[key] === "boolean");
    if (!valid || !EMPLOYEE_PAGE_PERMISSIONS.some(({ key }) => permissions[key] === true)) {
      return NextResponse.json({ error: "Pilih minimal satu halaman yang boleh diakses." }, { status: 400 });
    }
    const roleName = employee.role.name.startsWith("Karyawan:")
      ? employee.role.name
      : `Karyawan:${employee.id}`;
    const role = await prisma.role.upsert({
      where: { companyId_name: { companyId: session.companyId, name: roleName } },
      update: { permissions: JSON.stringify(permissions as PermissionMap) },
      create: { companyId: session.companyId, name: roleName, permissions: JSON.stringify(permissions as PermissionMap) },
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
