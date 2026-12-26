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


type DateBounds = { gte: Date; lt: Date };

// Delegate Prisma sales/purchase tidak boleh digabung union lalu
// dipanggil (TS2349: expression not callable). Panggilan dipisah
// per model, argumen dan hasil dinormalisasi sama persis.
async function invoicePeriodQueries(
  sales: boolean,
  companyId: string,
  cur: DateBounds,
  prev: DateBounds,
  todayBounds: DateBounds,
) {
  const notVoid = { status: { notIn: ["VOID", "DRAFT"] } };
  const totalWhere = { companyId, ...notVoid, transDate: cur };
  const prevWhere = { companyId, ...notVoid, transDate: prev };
  const unpaidWhere = { companyId, status: { in: ["OPEN", "PARTIAL"] }, balanceDue: { gt: 0 } };
  const overdueWhere = { ...unpaidWhere, dueDate: { lt: todayBounds.gte } };
  if (sales) {
    const [totalAgg, totalPrevAgg, unpaidAgg, overdueAgg, invoiceRows, contactGroups] =
      await Promise.all([
        prisma.salesInvoice.aggregate({ where: totalWhere, _sum: { grandTotal: true }, _count: { _all: true } }),
        prisma.salesInvoice.aggregate({ where: prevWhere, _sum: { grandTotal: true } }),
        prisma.salesInvoice.aggregate({ where: unpaidWhere, _sum: { balanceDue: true }, _count: { _all: true } }),
        prisma.salesInvoice.aggregate({ where: overdueWhere, _sum: { balanceDue: true }, _count: { _all: true } }),
        prisma.salesInvoice.findMany({ where: totalWhere, select: { transDate: true, grandTotal: true }, orderBy: { transDate: "asc" }, take: 5000 }),
        prisma.salesInvoice.groupBy({ by: ["contactId"], where: totalWhere, _sum: { grandTotal: true }, _count: { _all: true }, orderBy: { _sum: { grandTotal: "desc" } }, take: 10 }),
      ]);
    return { totalAgg, totalPrevAgg, unpaidAgg, overdueAgg, invoiceRows, contactGroups };
  }
  const [totalAgg, totalPrevAgg, unpaidAgg, overdueAgg, invoiceRows, contactGroups] =
    await Promise.all([
      prisma.purchaseInvoice.aggregate({ where: totalWhere, _sum: { grandTotal: true }, _count: { _all: true } }),
      prisma.purchaseInvoice.aggregate({ where: prevWhere, _sum: { grandTotal: true } }),
      prisma.purchaseInvoice.aggregate({ where: unpaidWhere, _sum: { balanceDue: true }, _count: { _all: true } }),
      prisma.purchaseInvoice.aggregate({ where: overdueWhere, _sum: { balanceDue: true }, _count: { _all: true } }),
      prisma.purchaseInvoice.findMany({ where: totalWhere, select: { transDate: true, grandTotal: true }, orderBy: { transDate: "asc" }, take: 5000 }),
      prisma.purchaseInvoice.groupBy({ by: ["contactId"], where: totalWhere, _sum: { grandTotal: true }, _count: { _all: true }, orderBy: { _sum: { grandTotal: "desc" } }, take: 10 }),
    ]);
  return { totalAgg, totalPrevAgg, unpaidAgg, overdueAgg, invoiceRows, contactGroups };
}

async function invoiceStatusQueries(sales: boolean, companyId: string, today: string) {
  const overdueWhere = {
    companyId,
    status: { in: ["OPEN", "PARTIAL"] },
    balanceDue: { gt: 0 },
    dueDate: { lt: bounds(today, today).gte },
  };
  const statusWhere = { companyId, status: { in: ["OPEN", "PARTIAL", "PAID"] } };
  if (sales) {
    const [openCount, partialCount, overdueCount, statusGroups] = await Promise.all([
      prisma.salesInvoice.count({ where: { companyId, status: "OPEN" } }),
      prisma.salesInvoice.count({ where: { companyId, status: "PARTIAL" } }),
      prisma.salesInvoice.count({ where: overdueWhere }),
      prisma.salesInvoice.groupBy({ by: ["status"], where: statusWhere, _sum: { grandTotal: true, balanceDue: true }, _count: { _all: true } }),
    ]);
    return { openCount, partialCount, overdueCount, statusGroups };
  }
  const [openCount, partialCount, overdueCount, statusGroups] = await Promise.all([
    prisma.purchaseInvoice.count({ where: { companyId, status: "OPEN" } }),
    prisma.purchaseInvoice.count({ where: { companyId, status: "PARTIAL" } }),
    prisma.purchaseInvoice.count({ where: overdueWhere }),
    prisma.purchaseInvoice.groupBy({ by: ["status"], where: statusWhere, _sum: { grandTotal: true, balanceDue: true }, _count: { _all: true } }),
  ]);
  return { openCount, partialCount, overdueCount, statusGroups };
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
  const direction = sales ? "IN" : "OUT";
  const notVoid = { status: { notIn: ["VOID", "DRAFT"] } };

  const [
    { totalAgg, totalPrevAgg, unpaidAgg, overdueAgg, invoiceRows, contactGroups },
    payAgg,
    payPrevAgg,
    paymentRows,
  ] = await Promise.all([
    invoicePeriodQueries(sales, companyId, cur, prev, todayBounds),
    prisma.payment.aggregate({
      where: { companyId, direction, paymentDate: cur },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.payment.aggregate({
      where: { companyId, direction, paymentDate: prev },
      _sum: { amount: true },
    }),
    prisma.payment.findMany({
      where: { companyId, direction, paymentDate: cur },
      select: { paymentDate: true, amount: true },
      orderBy: { paymentDate: "asc" },
      take: 5000,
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

  // Grafik Salesperson (Penjualan): satu query join document_meta
  // runtime; tabel belum ada -> kosong, bukan error.
  let salespeople: { name: string; qty: number; total: number }[] = [];
  if (sales) {
    try {
      const rows = (await prisma.$queryRawUnsafe(
        `SELECT m."salespersonName" AS name, COUNT(*) AS qty, SUM(i."grandTotal") AS total
         FROM "document_meta" m
         JOIN "SalesInvoice" i ON i."id" = m."docId"
         WHERE m."companyId" = ? AND m."docType" = 'SALES_INVOICE'
           AND m."salespersonName" IS NOT NULL AND m."salespersonName" <> ''
           AND i."companyId" = ? AND i."status" NOT IN ('VOID', 'DRAFT')
           AND i."transDate" >= ? AND i."transDate" < ?
         GROUP BY m."salespersonName"
         ORDER BY total DESC
         LIMIT 10`,
        companyId,
        companyId,
        cur.gte.toISOString(),
        cur.lt.toISOString(),
      )) as { name: string; qty: unknown; total: unknown }[];
      salespeople = rows.map((r) => ({
        name: String(r.name),
        qty: Number(r.qty),
        total: Number(r.total ?? 0),
      }));
    } catch {
      salespeople = [];
    }
  }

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
    salespeople,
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
  const { openCount, partialCount, overdueCount, statusGroups: statusGroupRows } =
    await invoiceStatusQueries(sales, companyId, today);
  const statusGroups = statusGroupRows as {
    status: string;
    _sum: { grandTotal: unknown; balanceDue: unknown };
    _count: { _all: number };
  }[];
  const base = sales ? "/penjualan" : "/pembelian";
  const byStatus = new Map(statusGroups.map((g) => [g.status, g]));
  const flowStep = (label: string, statuses: string[]) => ({
    label,
    count: statuses.reduce((acc, st) => acc + (byStatus.get(st)?._count._all ?? 0), 0),
    total: statuses.reduce(
      (acc, st) => acc + Number(byStatus.get(st)?._sum.grandTotal ?? 0),
      0,
    ),
    href: base,
  });
  return {
    kind,
    periods: { day, month, year },
    flow: [
      flowStep(sales ? "Tagihan Penjualan" : "Tagihan Pembelian", ["OPEN", "PARTIAL", "PAID"]),
      flowStep("Belum Lunas", ["OPEN"]),
      flowStep("Dibayar Sebagian", ["PARTIAL"]),
      flowStep("Lunas", ["PAID"]),
    ],
    unfinished: [
      { label: sales ? "Tagihan Belum Dibayar" : "Tagihan Pembelian Belum Dibayar", count: openCount, href: base },
      { label: "Dibayar Sebagian", count: partialCount, href: base },
      { label: "Jatuh Tempo", count: overdueCount, href: base },
    ],
  };
}
