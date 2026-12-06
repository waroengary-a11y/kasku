import { NextResponse } from "next/server";
import { clearSessionCookie, getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function POST() {
  try {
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
  } catch (err) {
    console.error("[POST /api/auth/session]", err);
    return NextResponse.json({ error: "Gagal keluar." }, { status: 500 });
  }
}

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ user: null }, { status: 401 });

    // Role + permissions sudah dibaca sekali di getSession (P1-5).
    if (!session.isActive) return NextResponse.json({ user: null }, { status: 401 });
    const company = await prisma.company.findUnique({ where: { id: session.companyId } });
    // Bentuk `user` di respons TIDAK berubah: hanya field payload sesi
    // (tanpa roleName/permissions/isActive yang kini dibawa getSession).
    const { userId, companyId, email, name, sv } = session;
    return NextResponse.json({ user: { userId, companyId, email, name, sv }, company, roleName: session.roleName, permissions: session.permissions });
  } catch (err) {
    console.error("[GET /api/auth/session]", err);
    return NextResponse.json({ user: null }, { status: 401 });
  }
}
