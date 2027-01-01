import { prisma } from "@/lib/prisma";
import { jakartaRangeBounds } from "@/lib/cash-bank-core";

// Kumpulan Penjualan per channel per tanggal (25 Des 2026, konsep
// user): menu Penjualan menampilkan grup Offline/GoFood/GrabFood/
// ShopeeFood berisi total + jumlah transaksi + rincian pembayaran
// untuk satu tanggal, ketuk grup masuk rincian transaksinya.
// Channel tersimpan di PosTransaction.channelId (indeks
// companyId+channelId+transDate sudah ada); tagihan manual = invoice
// penjualan tanpa PosTransaction, grup terpisah, tidak masuk total
// channel POS. Total dihitung server satu aggregate GROUP BY
// channel+metode; rincian pagination 50 keyset. Tanpa polling.

export {
  buildSalesGroups,
  normalizeSalesGroupDate,
  SALES_GROUP_CHANNELS,
  type SalesGroup,
  type SalesGroupChannelId,
  type SalesGroupMethod,
  type SalesGroupsResult,
} from "@/lib/sales-groups-core";
import {
  buildSalesGroups,
  type ManualAggRow,
  type PaymentAggRow,
  type PosAggRow,
  type SalesGroupChannelId,
  type SalesGroupsResult,
} from "@/lib/sales-groups-core";

export async function getSalesGroups(
  companyId: string,
  dateOnly: string,
): Promise<SalesGroupsResult> {
  const { startText, endExclusiveText } = jakartaRangeBounds({ from: dateOnly, to: dateOnly });
  const [posAgg, paymentAgg, manualAgg] = await Promise.all([
    prisma.$queryRawUnsafe<PosAggRow[]>(
      `SELECT pt."channelId" AS channelId, COALESCE(SUM(pt."grandTotal"),0) AS total, COUNT(*) AS count
       FROM "PosTransaction" pt
       LEFT JOIN "SalesInvoice" si ON si."id" = pt."invoiceId"
       WHERE pt."companyId" = ? AND pt."transDate" >= ? AND pt."transDate" < ?
         AND (si."id" IS NULL OR si."status" <> 'VOID')
         AND NOT EXISTS (SELECT 1 FROM "AuditLog" al WHERE al."companyId"=pt."companyId" AND al."auditableType"='PosTransaction' AND al."auditableId"=pt."id" AND al."action"='VOID')
       GROUP BY pt."channelId"`,
      companyId, startText, endExclusiveText,
    ),
    prisma.$queryRawUnsafe<PaymentAggRow[]>(
      `SELECT pt."channelId" AS channelId, p."method" AS method,
              COALESCE(SUM(p."amount"),0) AS total, COUNT(*) AS count
       FROM "Payment" p
       JOIN "PaymentAllocation" pa ON pa."paymentId" = p."id"
         AND pa."targetType" = 'SALES_INVOICE'
       JOIN "PosTransaction" pt ON pt."invoiceId" = pa."targetId"
       WHERE p."companyId" = ? AND pt."companyId" = ?
         AND pt."transDate" >= ? AND pt."transDate" < ?
         AND NOT EXISTS (SELECT 1 FROM "AuditLog" al WHERE al."companyId"=pt."companyId" AND al."auditableType"='PosTransaction' AND al."auditableId"=pt."id" AND al."action"='VOID')
       GROUP BY pt."channelId", p."method"`,
      companyId, companyId, startText, endExclusiveText,
    ),
    prisma.$queryRawUnsafe<ManualAggRow[]>(
      `SELECT COALESCE(SUM(si."grandTotal"),0) AS total, COUNT(*) AS count
       FROM "SalesInvoice" si
       WHERE si."companyId" = ? AND si."transDate" >= ? AND si."transDate" < ?
         AND si."status" <> 'VOID'
         AND NOT EXISTS (SELECT 1 FROM "PosTransaction" pt WHERE pt."invoiceId" = si."id")`,
      companyId, startText, endExclusiveText,
    ),
  ]);
  return buildSalesGroups(dateOnly, posAgg, paymentAgg, manualAgg[0] ?? { total: 0, count: 0 });
}

export interface SalesGroupDetailRow {
  id: string;
  invoiceId: string | null;
  transactionNo: string;
  invoiceNo: string | null;
  transDate: string;
  grandTotal: number;
  paymentMethod: string;
  cashierName: string | null;
  cashierId: string | null;
  shiftId: string | null;
  contactName: string;
  status: string | null;
  balanceDue: number | null;
}

function encodeCursor(parts: string[]): string {
  return Buffer.from(JSON.stringify(parts), "utf8").toString("base64url");
}
function decodeCursor(cursor: string | null | undefined): string[] | null {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    return Array.isArray(parsed) && parsed.every((x) => typeof x === "string") ? parsed : null;
  } catch {
    return null;
  }
}

export async function getSalesGroupDetail(
  companyId: string,
  dateOnly: string,
  channelId: SalesGroupChannelId,
  cursor?: string | null,
  limit = 50,
): Promise<{ rows: SalesGroupDetailRow[]; nextCursor: string | null }> {
  const { startText, endExclusiveText } = jakartaRangeBounds({ from: dateOnly, to: dateOnly });
  const start = new Date(startText!);
  const end = new Date(endExclusiveText!);
  const cur = decodeCursor(cursor);
  const take = Math.min(Math.max(limit, 1), 50) + 1;

  if (channelId === "manual") {
    const invoices = await prisma.salesInvoice.findMany({
      where: {
        companyId,
        transDate: { gte: start, lt: end },
        status: { not: "VOID" },
        posTransactions: { none: {} },
        ...(cur
          ? {
              OR: [
                { transDate: { lt: new Date(cur[0]) } },
                { transDate: new Date(cur[0]), createdAt: { lt: new Date(cur[1]) } },
                { transDate: new Date(cur[0]), createdAt: new Date(cur[1]), id: { lt: cur[2] } },
              ],
            }
          : {}),
      },
      include: { contact: { select: { name: true } } },
      orderBy: [{ transDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      take,
    });
    const page = invoices.slice(0, take - 1);
    const last = page[page.length - 1];
    return {
      rows: page.map((inv: (typeof page)[number]) => ({
        id: inv.id,
        invoiceId: inv.id,
        transactionNo: inv.invoiceNo,
        invoiceNo: inv.invoiceNo,
        transDate: inv.transDate.toISOString(),
        grandTotal: Number(inv.grandTotal),
        paymentMethod: inv.status === "PAID" ? "Lunas" : "Belum lunas",
        cashierName: null,
        cashierId: null,
        shiftId: null,
        contactName: inv.contact?.name ?? "-",
        status: inv.status,
        balanceDue: Number(inv.balanceDue),
      })),
      nextCursor:
        invoices.length > take - 1 && last
          ? encodeCursor([last.transDate.toISOString(), last.createdAt.toISOString(), last.id])
          : null,
    };
  }

  const voided = await prisma.auditLog.findMany({
    where: { companyId, auditableType: "PosTransaction", action: "VOID" },
    select: { auditableId: true },
  });
  const txs = await prisma.posTransaction.findMany({
    where: {
      companyId,
      channelId,
      id: { notIn: voided.map((v: { auditableId: string }) => v.auditableId) },
      transDate: { gte: start, lt: end },
      OR: [{ invoiceId: null }, { invoice: { status: { not: "VOID" } } }],
      ...(cur
        ? {
            AND: [
              {
                OR: [
                  { transDate: { lt: new Date(cur[0]) } },
                  { transDate: new Date(cur[0]), createdAt: { lt: new Date(cur[1]) } },
                  { transDate: new Date(cur[0]), createdAt: new Date(cur[1]), id: { lt: cur[2] } },
                ],
              },
            ],
          }
        : {}),
    },
    include: { invoice: { select: { invoiceNo: true, status: true, balanceDue: true } } },
    orderBy: [{ transDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    take,
  });
  const page = txs.slice(0, take - 1);
  const last = page[page.length - 1];
  return {
    rows: page.map((tx: (typeof page)[number]) => ({
      id: tx.id,
      invoiceId: tx.invoiceId,
      transactionNo: tx.transactionNo,
      invoiceNo: tx.invoice?.invoiceNo ?? null,
      transDate: tx.transDate.toISOString(),
      grandTotal: Number(tx.grandTotal),
      paymentMethod: tx.paymentMethod,
      cashierName: tx.cashierName,
      cashierId: tx.cashierId,
      shiftId: tx.shiftId,
      contactName: tx.contactName,
      status: tx.invoice?.status ?? null,
      balanceDue: tx.invoice ? Number(tx.invoice.balanceDue) : null,
    })),
    nextCursor:
      txs.length > take - 1 && last
        ? encodeCursor([last.transDate.toISOString(), last.createdAt.toISOString(), last.id])
        : null,
  };
}
