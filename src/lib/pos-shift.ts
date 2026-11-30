import { prisma } from "@/lib/prisma";

export async function getShiftCashSummary(
  companyId: string,
  shiftId: string,
  cashAccountId: string,
  openedAt: Date,
  asOf = new Date(),
) {
  const [transactions, journalLines] = await Promise.all([
    prisma.posTransaction.findMany({
      where: {
        shiftId,
        channelId: "offline",
        paymentMethod: "Tunai",
        cashAccountId,
        // Ignore invoices that were voided or safely deleted during this shift.
        invoice: { is: { status: { not: "VOID" } } },
      },
      select: { grandTotal: true },
    }),
    prisma.journalLine.findMany({
      where: {
        accountId: cashAccountId,
        journalEntry: {
          is: {
            companyId,
            status: "POSTED",
            createdAt: { gte: openedAt, lte: asOf },
          },
        },
      },
      select: { debit: true, credit: true },
    }),
  ]);

  const cashSales = Math.round(transactions.reduce((total, transaction) => total + Number(transaction.grandTotal), 0));
  const cashMovement = Math.round(journalLines.reduce((total, line) => total + Number(line.debit) - Number(line.credit), 0));
  return {
    cashSales,
    cashMovement,
    otherCashMovement: cashMovement - cashSales,
  };
}

export function serializeShiftAmounts<T extends {
  id: string;
  cashierId: string;
  cashierName: string;
  cashAccountId: string;
  cashAccountName: string;
  openingCash: unknown;
  openedAt: Date;
  status: string;
  closedAt: Date | null;
  closingCash: unknown;
  expectedCash: unknown;
  cashDifference: unknown;
}>(shift: T, cashSummary = { cashSales: 0, cashMovement: 0, otherCashMovement: 0 }) {
  const openingCash = Number(shift.openingCash);
  const expectedCash = shift.expectedCash === null ? openingCash + cashSummary.cashMovement : Number(shift.expectedCash);
  return {
    id: shift.id,
    cashierId: shift.cashierId,
    cashierName: shift.cashierName,
    cashAccountId: shift.cashAccountId,
    cashAccountName: shift.cashAccountName,
    openingCash,
    cashSales: cashSummary.cashSales,
    cashMovement: cashSummary.cashMovement,
    otherCashMovement: cashSummary.otherCashMovement,
    expectedCash,
    closingCash: shift.closingCash === null ? null : Number(shift.closingCash),
    cashDifference: shift.cashDifference === null ? null : Number(shift.cashDifference),
    openedAt: shift.openedAt.toISOString(),
    closedAt: shift.closedAt?.toISOString() ?? null,
    status: shift.status,
  };
}
