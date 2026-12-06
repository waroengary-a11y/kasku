import { NextResponse } from "next/server";
import { clearSessionCookie, getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

// Logout dari SEMUA sesi (semua perangkat): menaikkan User.sessionVersion
// sehingga semua token JWT dengan versi lama langsung tidak berlaku —
// dicek di getSession (src/lib/auth.ts). Dipakai alur logout kasir di APK
// (setelah shift ditutup dan kas dihitung). Logout owner TIDAK memakai ini:
// owner keluar lokal saja lewat POST /api/auth/session.
//
// Batasan: sesi yang sedang login di perangkat lain tetap terlihat login
// sampai perangkat itu memanggil API berikutnya (saat itu dijawab 401 dan
// aplikasi mengarahkannya ke Login).
export async function POST() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });

    // Jangan cabut sesi selagi shift milik kasir masih buka — tutup shift
    // dan hitung kas dulu. Sama seperti POST /api/auth/session.
    const activeShift = await prisma.cashierShift.findUnique({
      where: { registerLockKey: session.companyId },
      select: { cashierId: true, status: true },
    });
    if (activeShift?.cashierId === session.userId && activeShift.status !== "CLOSED") {
      return NextResponse.json(
        { error: "Tutup shift dan hitung kas sebelum keluar.", closeShiftFirst: true },
        { status: 409 },
      );
    }

    await prisma.user.update({
      where: { id: session.userId },
      data: { sessionVersion: { increment: 1 } },
    });
    await clearSessionCookie();
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Logout-all error:", err);
    return NextResponse.json({ error: "Gagal keluar dari semua sesi." }, { status: 500 });
  }
}
