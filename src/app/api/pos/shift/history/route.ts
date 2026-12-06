import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { hasPagePermission } from "@/lib/permissions";

// Riwayat kehadiran/shift (dipakai menu Hadir + Riwayat Shift di APK).
// Jam masuk = saat membuka shift Kasir POS, jam pulang = saat shift ditutup
// (sama seperti modul Kehadiran di web).
//
// PENTING: kasir hanya mendapat shift miliknya sendiri
// (cashierId === session.userId) — data kehadiran tiap kasir tetap privat.
// Owner mendapat SEMUA shift perusahaan (4 Des 2026): Riwayat Shift adalah
// alat pengawasan owner atas shift para kasir. Owner sendiri tidak pernah
// membuka shift, jadi daftarnya berisi shift-shift kasir.
export async function GET() {
  try {
    const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });

  // Role + permissions sudah dibaca sekali di getSession (P1-5): tanpa query ulang.
  if (!session.isActive) return NextResponse.json({ error: "Akun tidak aktif." }, { status: 403 });

  const isOwner = session.roleName === "Owner";
  if (!isOwner && !hasPagePermission(session.permissions, "pos")) {
    return NextResponse.json({ error: "Akun ini tidak memiliki akses Kasir POS." }, { status: 403 });
  }

  const shifts = await prisma.cashierShift.findMany({
    where: isOwner
      ? { companyId: session.companyId }
      : { companyId: session.companyId, cashierId: session.userId },
    orderBy: { openedAt: "desc" },
    take: 100,
    select: {
      id: true,
      cashierName: true,
      cashAccountName: true,
      openingCash: true,
      expectedCash: true,
      closingCash: true,
      cashDifference: true,
      status: true,
      openedAt: true,
      closedAt: true,
    },
  });

  return NextResponse.json({
    shifts: shifts.map((shift) => ({
      id: shift.id,
      cashierName: shift.cashierName,
      cashAccountName: shift.cashAccountName,
      openingCash: Number(shift.openingCash),
      expectedCash: shift.expectedCash === null ? null : Number(shift.expectedCash),
      closingCash: shift.closingCash === null ? null : Number(shift.closingCash),
      cashDifference: shift.cashDifference === null ? null : Number(shift.cashDifference),
      status: shift.status,
      openedAt: shift.openedAt.toISOString(),
      closedAt: shift.closedAt?.toISOString() ?? null,
    })),
  });
  } catch (err) {
    console.error("[GET /api/pos/shift/history]", err);
    return NextResponse.json({ error: "Gagal mengambil riwayat shift." }, { status: 500 });
  }
}
