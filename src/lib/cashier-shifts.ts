import { prisma } from "@/lib/prisma";

export async function getRecentCashierShifts(companyId: string, cashierId?: string) {
  const shifts = await prisma.cashierShift.findMany({
    where: { companyId, ...(cashierId ? { cashierId } : {}) },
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

  return shifts.map((shift) => ({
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
  }));
}
