import { NextResponse } from "next/server";
import { clearSessionCookie, getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function POST() {
  const session = await getSession();
  if (session) {
    const activeShift = await prisma.cashierShift.findUnique({
      where: { registerLockKey: session.companyId },
      select: { cashierId: true, status: true },
    });
    if (activeShift?.cashierId === session.userId && activeShift.status !== "CLOSED") {
      return NextResponse.json({ error: "Tutup shift dan hitung kas sebelum keluar.", closeShiftFirst: true }, { status: 409 });
    }
  }
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ user: null }, { status: 401 });

  const [company, membership] = await Promise.all([
    prisma.company.findUnique({ where: { id: session.companyId } }),
    prisma.companyUser.findUnique({
      where: { companyId_userId: { companyId: session.companyId, userId: session.userId } },
      include: { role: { select: { name: true, permissions: true } } },
    }),
  ]);
  if (!membership?.isActive) return NextResponse.json({ user: null }, { status: 401 });
  return NextResponse.json({ user: session, company, roleName: membership.role.name, permissions: membership.role.permissions });
}
