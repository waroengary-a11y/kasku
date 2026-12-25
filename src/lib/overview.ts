import { prisma } from "@/lib/prisma";
import { jakartaRangeBounds } from "@/lib/cash-bank-core";
import {
  bucketIndex,
  bucketLabels,
  jakartaTodayString,
  periodRange,
  type OverviewData,
  type OverviewKind,
  type OverviewPeriod,
  type OverviewPeriodData,
} from "@/lib/overview-core";

// Agregat Overview Penjualan/Pembelian dari data existing.
// Hemat D1: per periode hanya aggregate/groupBy terindeks
// (companyId+transDate / companyId+paymentDate), tanpa N+1,
// tanpa polling. Seri grafik dibucket dari baris tanggal+total
// periode berjalan saja.

const PERIODS: OverviewPeriod[] = ["day", "month", "year"];

function bounds(from: string, to: string) {
  const { startText, endExclusiveText } = jakartaRangeBounds({ from, to });
  return { gte: new Date(startText!), lt: new Date(endExclusiveText!) };
}

async function periodData(
  companyId: string,
  kind: OverviewKind,
  period: OverviewPeriod,
  today: string,
): Promise<OverviewPeriodData> {
  const range = periodRange(period, today);
  const cur = bounds(range.from, range.to);
  const prev = bounds(range.prevFrom, range.prevTo);
  const todayBounds = bounds(today, today);
  const sales = kind === "sales";
  const invoiceModel = sales ? prisma.salesInvoice : prisma.purchaseInvoice;
  const direction = sales ? "IN" : "OUT";
  const notVoid = { status: { notIn: ["VOID", "DRAFT"] } };

  const [
    totalAgg,
    totalPrevAgg,
    payAgg,
    payPrevAgg,
    unpaidAgg,
    overdueAgg,
    invoiceRows,
    paymentRows,
    contactGroups,
  ] = await Promise.all([
    invoiceModel.aggregate({
      where: { companyId, ...notVoid, transDate: cur },
      _sum: { grandTotal: true },
      _count: { _all: true },
    }),
    invoiceModel.aggregate({
      where: { companyId, ...notVoid, transDate: prev },
      _sum: { grandTotal: true },
    }),
    prisma.payment.aggregate({
      where: { companyId, direction, paymentDate: cur },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.payment.aggregate({
      where: { companyId, direction, paymentDate: prev },
      _sum: { amount: true },
    }),
    invoiceModel.aggregate({
      where: { companyId, status: { in: ["OPEN", "PARTIAL"] }, balanceDue: { gt: 0 } },
      _sum: { balanceDue: true },
      _count: { _all: true },
    }),
    invoiceModel.aggregate({
      where: {
        companyId,
        status: { in: ["OPEN", "PARTIAL"] },
        balanceDue: { gt: 0 },
        dueDate: { lt: todayBounds.gte },
      },
      _sum: { balanceDue: true },
      _count: { _all: true },
    }),
    invoiceModel.findMany({
      where: { companyId, ...notVoid, transDate: cur },
      select: { transDate: true, grandTotal: true },
      orderBy: { transDate: "asc" },
      take: 5000,
    }),
    prisma.payment.findMany({
      where: { companyId, direction, paymentDate: cur },
      select: { paymentDate: true, amount: true },
      orderBy: { paymentDate: "asc" },
      take: 5000,
    }),
    invoiceModel.groupBy({
      by: ["contactId"],
      where: { companyId, ...notVoid, transDate: cur },
      _sum: { grandTotal: true },
      _count: { _all: true },
      orderBy: { _sum: { grandTotal: "desc" } },
      take: 10,
    }),
  ]);

  const labels = bucketLabels(period, today);
  const buckets = labels.map((label) => ({ label, total: 0, payments: 0 }));
  for (const row of invoiceRows as { transDate: Date; grandTotal: unknown }[]) {
    const i = bucketIndex(period, row.transDate.toISOString());
    if (buckets[i]) buckets[i].total += Number(row.grandTotal);
  }
  for (const row of paymentRows) {
    const i = bucketIndex(period, row.paymentDate.toISOString());
    if (buckets[i]) buckets[i].payments += Number(row.amount);
  }

  // Produk teratas periode berjalan: satu groupBy item + satu
  // query nama produk (bukan N+1).
  const itemWhere = sales
    ? { salesInvoice: { companyId, ...notVoid, transDate: cur } }
    : { purchaseInvoice: { companyId, ...notVoid, transDate: cur } };
  const itemGroups = sales
    ? await prisma.salesInvoiceItem.groupBy({
        by: ["productId", "description"],
        where: itemWhere as never,
        _sum: { qty: true, lineTotal: true },
        orderBy: { _sum: { lineTotal: "desc" } },
        take: 10,
      })
    : await prisma.purchaseInvoiceItem.groupBy({
        by: ["productId", "description"],
        where: itemWhere as never,
        _sum: { qty: true, lineTotal: true },
        orderBy: { _sum: { lineTotal: "desc" } },
        take: 10,
      });
  const productIds = itemGroups
    .map((g: { productId: string | null }) => g.productId)
    .filter((id: string | null): id is string => Boolean(id));
  const products = productIds.length
    ? await prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, name: true },
      })
    : [];
  const productName = new Map(products.map((p: { id: string; name: string }) => [p.id, p.name]));

  const contactIds = (contactGroups as { contactId: string }[]).map((g) => g.contactId);
  const contacts = contactIds.length
    ? await prisma.contact.findMany({
        where: { id: { in: contactIds } },
        select: { id: true, name: true },
      })
    : [];
  const contactName = new Map(contacts.map((c: { id: string; name: string }) => [c.id, c.name]));

  const total = Number(totalAgg._sum.grandTotal ?? 0);
  const payments = Number(payAgg._sum.amount ?? 0);
  return {
    kpi: {
      total,
      totalCount: totalAgg._count._all,
      totalPrev: Number(totalPrevAgg._sum.grandTotal ?? 0),
      payments,
      paymentsCount: payAgg._count._all,
      paymentsPrev: Number(payPrevAgg._sum.amount ?? 0),
      unpaid: Number(unpaidAgg._sum.balanceDue ?? 0),
      unpaidCount: unpaidAgg._count._all,
      overdue: Number(overdueAgg._sum.balanceDue ?? 0),
      overdueCount: overdueAgg._count._all,
      paidRatio: total > 0 ? Math.min(100, (payments / total) * 100) : 0,
    },
    buckets,
    topProducts: itemGroups.map(
      (g: { productId: string | null; description: string; _sum: { qty: unknown; lineTotal: unknown } }) => ({
        name: String((g.productId && productName.get(g.productId)) || g.description),
        qty: Number(g._sum.qty ?? 0),
        total: Number(g._sum.lineTotal ?? 0),
      }),
    ),
    topContacts: (contactGroups as { contactId: string; _sum: { grandTotal: unknown }; _count: { _all: number } }[]).map(
      (g) => ({
        name: String(contactName.get(g.contactId) || "-"),
        qty: g._count._all,
        total: Number(g._sum.grandTotal ?? 0),
      }),
    ),
  };
}

export async function getOverview(companyId: string, kind: OverviewKind): Promise<OverviewData> {
  const today = jakartaTodayString();
  const [day, month, year] = await Promise.all(
    PERIODS.map((period) => periodData(companyId, kind, period, today)),
  );
  const sales = kind === "sales";
  const invoiceModel = sales ? prisma.salesInvoice : prisma.purchaseInvoice;
  const [openCount, partialCount, overdueCount] = await Promise.all([
    invoiceModel.count({ where: { companyId, status: "OPEN" } }),
    invoiceModel.count({ where: { companyId, status: "PARTIAL" } }),
    invoiceModel.count({
      where: {
        companyId,
        status: { in: ["OPEN", "PARTIAL"] },
        balanceDue: { gt: 0 },
        dueDate: { lt: bounds(today, today).gte },
      },
    }),
  ]);
  const base = sales ? "/penjualan" : "/pembelian";
  return {
    kind,
    periods: { day, month, year },
    unfinished: [
      { label: sales ? "Tagihan Belum Dibayar" : "Tagihan Pembelian Belum Dibayar", count: openCount, href: base },
      { label: "Dibayar Sebagian", count: partialCount, href: base },
      { label: "Jatuh Tempo", count: overdueCount, href: base },
    ],
  };
}
