import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { hasPagePermission } from "@/lib/permissions";

// Riwayat kehadiran KHUSUS kasir yang login (dipakai menu Hadir di APK).
// Jam masuk = saat membuka shift Kasir POS, jam pulang = saat shift ditutup
// (sama seperti modul Kehadiran di web).
//
// PENTING: hanya shift milik akun yang login yang dikembalikan
// (cashierId === session.userId). Shift karyawan lain tidak pernah
// dikirim ke APK, jadi data kehadiran tiap akun tetap privat.
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });

  const membership = await prisma.companyUser.findUnique({
    where: { companyId_userId: { companyId: session.companyId, userId: session.userId } },
    select: { isActive: true, role: { select: { name: true, permissions: true } } },
  });
  if (!membership?.isActive) return NextResponse.json({ error: "Akun tidak aktif." }, { status: 403 });

  const isOwner = membership.role.name === "Owner";
  if (!isOwner && !hasPagePermission(membership.role.permissions, "pos")) {
    return NextResponse.json({ error: "Akun ini tidak memiliki akses Kasir POS." }, { status: 403 });
  }

  const shifts = await prisma.cashierShift.findMany({
    where: { companyId: session.companyId, cashierId: session.userId },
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
}
