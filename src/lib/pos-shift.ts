import { prisma } from "@/lib/prisma";

export async function getShiftCashSummary(
  companyId: string,
  shiftId: string,
  cashAccountId: string,
  openedAt: Date,
  asOf = new Date(),
) {
  // cashSales = total uang TUNAI yang masuk laci dari penjualan shift ini.
  // Dulu: jumlah grandTotal transaksi paymentMethod persis "Tunai" — itu
  // SALAH untuk pembayaran gabungan ("Tunai + QRIS"): grandTotal penuh
  // ikut terhitung padahal hanya kaki Tunai yang masuk laci (atau tidak
  // terhitung sama sekali karena paymentMethod-nya bukan "Tunai").
  // Sekarang: jumlah baris DEBIT jurnal penjualan pada akun kas shift
  // untuk faktur-faktur shift ini. Jurnal penjualan mendebit akun kas
  // HANYA sebesar kaki Tunai (kaki QRIS mendebit akun QRIS, dst.), jadi
  // angka ini tepat untuk tunai murni, QRIS murni (0), maupun gabungan.
  // Faktur VOID tetap dikecualikan seperti sebelumnya.
  const shiftTransactions = await prisma.posTransaction.findMany({
    where: {
      shiftId,
      channelId: "offline",
      // Ignore invoices that were voided or safely deleted during this shift.
      invoice: { is: { status: { not: "VOID" } } },
    },
    select: { invoice: { select: { journalEntryId: true } } },
  });
  const saleJournalIds = [
    ...new Set(
      shiftTransactions
        .map((t) => t.invoice?.journalEntryId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  // Agregat di SQL (0 baris mentah): aggregate({_sum}) mengembalikan
  // null bila tidak ada baris yang cocok.
  const [cashLinesAgg, linesAgg] = await Promise.all([
    saleJournalIds.length > 0
      ? prisma.journalLine.aggregate({
          where: { journalEntryId: { in: saleJournalIds }, accountId: cashAccountId },
          _sum: { debit: true },
        })
      : Promise.resolve({ _sum: { debit: null as number | null } }),
    prisma.journalLine.aggregate({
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
      _sum: { debit: true, credit: true },
    }),
  ]);

  const cashSales = Math.round(Number(cashLinesAgg._sum.debit ?? 0));
  const cashMovement = Math.round(Number(linesAgg._sum.debit ?? 0) - Number(linesAgg._sum.credit ?? 0));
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

// Akun kas shift OPEN milik user ini (untuk pembayaran Pembelian/Biaya oleh
// kasir: terkunci ke akun ini, sama seperti APK kasir). Null bila user tidak
// punya shift OPEN sendiri — termasuk bila shift aktif milik kasir lain atau
// sedang CLOSING; pembayaran tunai kasir harus diblokir dalam keadaan itu.
export async function getOwnOpenShiftCashAccount(
  companyId: string,
  userId: string,
): Promise<{ id: string; name: string } | null> {
  const shift = await prisma.cashierShift.findUnique({
    where: { registerLockKey: companyId },
    select: { cashierId: true, status: true, cashAccountId: true, cashAccountName: true },
  });
  if (!shift || shift.status !== "OPEN" || shift.cashierId !== userId) return null;
  return { id: shift.cashAccountId, name: shift.cashAccountName };
}
