import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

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
  if (typeof body.isActive !== "boolean") {
    return NextResponse.json({ error: "Status akun tidak valid." }, { status: 400 });
  }
  const employee = await prisma.companyUser.findFirst({
    where: { id: membershipId, companyId: session.companyId, role: { name: "Karyawan" } },
    select: { id: true },
  });
  if (!employee) return NextResponse.json({ error: "Akun karyawan tidak ditemukan." }, { status: 404 });

  await prisma.companyUser.update({ where: { id: employee.id }, data: { isActive: body.isActive } });
  return NextResponse.json({ ok: true, isActive: body.isActive });
}
