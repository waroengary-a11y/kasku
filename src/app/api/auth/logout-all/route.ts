import { NextResponse } from "next/server";
import { clearSessionCookie, getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

// Keluar perangkat ini saja. Dulu endpoint ini menaikkan
// User.sessionVersion untuk mematikan sesi perangkat lain; sejak
// 23 Des 2026 kasir boleh login bersamaan di mana saja, jadi tidak
// ada sesi yang dimatikan — endpoint dipertahankan untuk APK lama,
// isinya sama dengan logout biasa (tetap wajib tutup shift dulu).
export async function POST() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });

    // Jangan cabut sesi selagi shift milik kasir masih buka — tutup shift
    // dan hitung kas dulu. Sama seperti POST /api/auth/session.
    const activeShift = await prisma.cashierShift.findFirst({
      where: { companyId: session.companyId, cashierId: session.userId, status: { not: "CLOSED" } },
      select: { status: true },
    });
    if (activeShift) {
      return NextResponse.json(
        { error: "Tutup shift dan hitung kas sebelum keluar.", closeShiftFirst: true },
        { status: 409 },
      );
    }

    await clearSessionCookie();
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Logout-all error:", err);
    return NextResponse.json({ error: "Gagal keluar." }, { status: 500 });
  }
}
