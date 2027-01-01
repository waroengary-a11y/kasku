import { prisma } from "@/lib/prisma";
import { ensureD1Indexes } from "./d1-indexes";

export { shiftLockKey } from "./pos-shift-core";

export async function getShiftCashSummary(
  companyId: string,
  shiftId: string,
  cashAccountId: string,
  openedAt: Date,
  asOf = new Date(),
) {
  // Index JournalEntry(companyId,status,createdAt) dari
  // ensureD1Indexes membuat filter createdAt di bawah jadi range
  // scan jendela shift saja (sekali per isolate). Filter itu SENGAJA
  // tetap createdAt, bukan transDate: mutasi kas shift adalah uang
  // yang bergerak/dicatat selama shift, jadi jurnal backdate (atau
  // future-date) yang dibuat saat shift tetap harus terhitung —
  // mengganti ke transDate, walau rentangnya diperlebar, bisa
  // menghilangkan jurnal backdate jauh dan menggeser expectedCash.
  await ensureD1Indexes().catch(() => undefined);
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
  // UNION menjaga satu jurnal hanya dihitung sekali. Daftar transaksi
  // tetap di SQLite, sehingga jumlah parameter tetap saat shift ramai.
  const [saleRows, linesAgg] = await Promise.all([
    prisma.$queryRaw<Array<{ debit: number; credit: number }>>`
      WITH sales AS (
        SELECT pt.id, si.journalEntryId
        FROM PosTransaction pt
        JOIN SalesInvoice si ON si.id = pt.invoiceId AND si.companyId = pt.companyId
        WHERE pt.companyId = ${companyId} AND pt.shiftId = ${shiftId}
          AND pt.channelId = 'offline' AND si.status <> 'VOID'
      ), journals AS (
        SELECT journalEntryId AS id FROM sales WHERE journalEntryId IS NOT NULL
        UNION
        SELECT je.id FROM sales s
        JOIN JournalEntry je ON je.sourceId = s.id
        WHERE je.companyId = ${companyId} AND je.sourceType = 'SALE_PAYMENT_EDIT'
          AND je.status = 'POSTED'
      )
      SELECT COALESCE(SUM(jl.debit), 0) AS debit, COALESCE(SUM(jl.credit), 0) AS credit
      FROM JournalLine jl
      WHERE jl.accountId = ${cashAccountId} AND jl.journalEntryId IN (SELECT id FROM journals)
    `,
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

  const cashSales = Math.round(Number(saleRows[0]?.debit ?? 0) - Number(saleRows[0]?.credit ?? 0));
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

// Shift aktif (OPEN/CLOSING) milik kasir ini. Dicari per cashierId,
// bukan per kunci, supaya shift lama yang kuncinya masih companyId
// polos (sebelum perubahan ini) tetap terbaca sebagai shift pemiliknya.
export async function getOwnActiveShift(companyId: string, cashierId: string) {
  return prisma.cashierShift.findFirst({
    where: { companyId, cashierId, status: { not: "CLOSED" } },
    orderBy: { openedAt: "desc" },
  });
}

// Akun kas shift OPEN milik user ini (untuk pembayaran Pembelian/Biaya oleh
// kasir: terkunci ke akun ini, sama seperti APK kasir). Null bila user tidak
// punya shift OPEN sendiri atau sedang CLOSING.
export async function getOwnOpenShiftCashAccount(
  companyId: string,
  userId: string,
): Promise<{ id: string; name: string } | null> {
  const shift = await getOwnActiveShift(companyId, userId);
  if (!shift || shift.status !== "OPEN") return null;
  return { id: shift.cashAccountId, name: shift.cashAccountName };
}
