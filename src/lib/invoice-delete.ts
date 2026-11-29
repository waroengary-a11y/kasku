import { getCloudflareContext } from "@opennextjs/cloudflare";
import { isDatabaseAvailable, prisma } from "@/lib/prisma";

type InvoiceKind = "sales" | "purchase";
type D1Statement = { bind: (...values: unknown[]) => D1Statement };
type D1Binding = {
  prepare: (sql: string) => D1Statement;
  batch: (statements: D1Statement[]) => Promise<Array<{ success?: boolean; error?: string }>>;
};

type InvoiceRow = {
  id: string;
  companyId: string;
  status: string;
  paidAmount: unknown;
  journalEntryId: string | null;
  documentNo: string;
};

type MovementRow = {
  id: string;
  warehouseId: string;
  productId: string;
  sourceType: string;
  sourceId: string | null;
  qtyIn: unknown;
  qtyOut: unknown;
  unitCost: unknown;
  movementDate: Date;
};

type StockGroup = { warehouseId: string; productId: string; qty: number };

function getD1Binding(): D1Binding | null {
  try {
    const context = getCloudflareContext();
    const db = (context?.env as { DB?: D1Binding } | undefined)?.DB;
    return db ?? null;
  } catch {
    return null;
  }
}

function sqlStatement(db: D1Binding, sql: string, values: unknown[] = []) {
  return db.prepare(sql).bind(...values);
}

function roundQty(value: number) {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/**
 * Deletes invoices only after validating all linked payments and stock effects.
 * D1 writes use D1.batch (an atomic SQL batch); local SQLite uses a Prisma
 * interactive transaction. Prisma's D1 $transaction is intentionally avoided:
 * its adapter currently runs those queries individually.
 */
export async function deleteInvoicesSafely(input: {
  kind: InvoiceKind;
  ids: string[];
  companyId: string;
}) {
  if (!isDatabaseAvailable()) throw new Error("Database sedang tidak tersedia. Tidak ada data yang diubah.");
  const { kind, companyId } = input;
  const ids = [...new Set(input.ids.filter((id) => typeof id === "string" && id.trim()))];
  if (ids.length === 0) throw new Error("Pilih minimal satu transaksi.");
  if (ids.length > 100) throw new Error("Maksimal 100 transaksi dapat dihapus sekaligus.");
  if (ids.length !== input.ids.length) throw new Error("Daftar transaksi tidak valid atau berisi duplikat.");

  const targetType = kind === "sales" ? "SALES_INVOICE" : "PURCHASE_INVOICE";
  const movementType = kind === "sales" ? "SALE" : "PURCHASE";
  const expectedJournalType = kind === "sales" ? "SALES_INVOICE" : "PURCHASE_INVOICE";

  const invoices: InvoiceRow[] = kind === "sales"
    ? (await prisma.salesInvoice.findMany({
        where: { id: { in: ids }, companyId },
        select: { id: true, companyId: true, status: true, paidAmount: true, journalEntryId: true, invoiceNo: true },
      })).map((row) => ({ ...row, documentNo: row.invoiceNo }))
    : (await prisma.purchaseInvoice.findMany({
        where: { id: { in: ids }, companyId },
        select: { id: true, companyId: true, status: true, paidAmount: true, journalEntryId: true, billNo: true },
      })).map((row) => ({ ...row, documentNo: row.billNo }));

  if (invoices.length !== ids.length) {
    throw new Error("Sebagian transaksi tidak ditemukan atau bukan milik usaha ini. Tidak ada data yang diubah.");
  }

  const allocations = await prisma.paymentAllocation.findMany({
    where: { targetType, targetId: { in: ids } },
    include: { payment: true },
  });
  const paymentIds = [...new Set(allocations.map((row) => row.paymentId))];
  const allPaymentAllocations = paymentIds.length
    ? await prisma.paymentAllocation.findMany({ where: { paymentId: { in: paymentIds } } })
    : [];

  const selectedTargets = new Set(ids);
  const selectedAllocationKey = (allocation: { targetType: string; targetId: string }) =>
    allocation.targetType === targetType && selectedTargets.has(allocation.targetId);
  const unsafeSharedPayment = allPaymentAllocations.find((allocation) => !selectedAllocationKey(allocation));
  if (unsafeSharedPayment) {
    throw new Error("Ada pembayaran yang juga dipakai transaksi lain di luar pilihan. Pisahkan pembayaran itu dulu. Tidak ada data yang diubah.");
  }

  const allocationsByInvoice = new Map<string, number>();
  for (const allocation of allocations) {
    allocationsByInvoice.set(
      allocation.targetId,
      (allocationsByInvoice.get(allocation.targetId) ?? 0) + Number(allocation.allocatedAmount)
    );
  }
  for (const invoice of invoices) {
    const allocated = allocationsByInvoice.get(invoice.id) ?? 0;
    if (Math.abs(allocated - Number(invoice.paidAmount)) > 0.02) {
      throw new Error(`${invoice.documentNo}: jumlah pembayaran tidak cocok dengan alokasinya. Perlu diperiksa dulu; tidak ada data yang diubah.`);
    }
  }

  const payments = allocations.map((row) => row.payment);
  if (payments.some((payment) => payment.companyId !== companyId)) {
    throw new Error("Pembayaran terkait tidak cocok dengan usaha ini. Tidak ada data yang diubah.");
  }

  const linkedJournalIds = [...new Set([
    ...invoices.map((invoice) => invoice.journalEntryId).filter((id): id is string => Boolean(id)),
    ...payments.map((payment) => payment.journalEntryId).filter((id): id is string => Boolean(id)),
  ])];
  const journals = await prisma.journalEntry.findMany({
    where: {
      companyId,
      OR: [
        { id: { in: linkedJournalIds } },
        ...(kind === "sales" ? [{ sourceType: "SALES_INVOICE", sourceId: { in: ids } }] : []),
      ],
    },
  });
  const foundLinkedJournalIds = new Set(journals.map((journal) => journal.id));
  if (linkedJournalIds.some((journalId) => !foundLinkedJournalIds.has(journalId))) {
    throw new Error("Jurnal transaksi tidak ditemukan atau berbeda usaha. Tidak ada data yang diubah.");
  }
  const journalIds = [...foundLinkedJournalIds];
  const invoiceJournalById = new Map(invoices.map((invoice) => [invoice.journalEntryId, invoice.id]));
  const paymentJournalIds = new Set(payments.map((payment) => payment.journalEntryId).filter(Boolean));
  for (const journal of journals) {
    const invoiceId = invoiceJournalById.get(journal.id);
    if (invoiceId && (journal.sourceType !== expectedJournalType || (journal.sourceId && journal.sourceId !== invoiceId))) {
      throw new Error("Jurnal invoice terhubung ke transaksi lain. Tidak ada data yang diubah.");
    }
    const linkedSalesInvoiceId = journal.sourceType === "SALES_INVOICE" && journal.sourceId && selectedTargets.has(journal.sourceId)
      ? journal.sourceId
      : null;
    if (!invoiceId && linkedSalesInvoiceId) continue;
    if (!invoiceId && paymentJournalIds.has(journal.id) && journal.sourceType !== "PAYMENT") {
      throw new Error("Jurnal pembayaran terhubung ke transaksi lain. Tidak ada data yang diubah.");
    }
  }

  const movements: MovementRow[] = await prisma.stockMovement.findMany({
    where: { sourceType: movementType, sourceId: { in: ids } },
    select: { id: true, warehouseId: true, productId: true, sourceType: true, sourceId: true, qtyIn: true, qtyOut: true, unitCost: true, movementDate: true },
  });
  const grouped = new Map<string, StockGroup>();
  for (const movement of movements) {
    const key = `${movement.warehouseId}\u0000${movement.productId}`;
    const group = grouped.get(key) ?? { warehouseId: movement.warehouseId, productId: movement.productId, qty: 0 };
    group.qty += kind === "sales" ? Number(movement.qtyOut) : Number(movement.qtyIn);
    grouped.set(key, group);
  }
  const stockGroups = [...grouped.values()].map((group) => ({ ...group, qty: roundQty(group.qty) }));
  const stockRows = stockGroups.length
    ? await prisma.warehouseStock.findMany({
        where: { OR: stockGroups.map(({ warehouseId, productId }) => ({ warehouseId, productId })) },
        select: { warehouseId: true, productId: true, qtyOnHand: true, avgCost: true },
      })
    : [];
  const stockByKey = new Map(stockRows.map((row) => [`${row.warehouseId}\u0000${row.productId}`, row]));
  for (const group of stockGroups) {
    const stock = stockByKey.get(`${group.warehouseId}\u0000${group.productId}`);
    if (!stock) throw new Error("Data stok gudang tidak lengkap untuk transaksi ini. Tidak ada data yang diubah.");
    if (kind === "purchase" && Number(stock.qtyOnHand) + 0.000001 < group.qty) {
      throw new Error(`Stok ${group.productId} sudah dipakai atau dipindahkan. Penghapusan pembelian akan membuat stok negatif; tidak ada data yang diubah.`);
    }
  }

  // Purchase reversal changes moving-average cost. Rebuild each affected cost
  // from the surviving movement history, using the same weighted-in rule as buys.
  const rebuiltAvgCosts = new Map<string, number>();
  if (kind === "purchase" && stockGroups.length) {
    const allMovements: MovementRow[] = await prisma.stockMovement.findMany({
      where: { OR: stockGroups.map(({ warehouseId, productId }) => ({ warehouseId, productId })) },
      orderBy: [{ movementDate: "asc" }, { id: "asc" }],
      select: { id: true, warehouseId: true, productId: true, sourceId: true, sourceType: true, qtyIn: true, qtyOut: true, unitCost: true, movementDate: true },
    });
    const removedIds = new Set(movements.map((movement) => movement.id));
    const states = new Map<string, { qty: number; avgCost: number }>();
    for (const movement of allMovements) {
      if (removedIds.has(movement.id)) continue;
      const key = `${movement.warehouseId}\u0000${movement.productId}`;
      const state = states.get(key) ?? { qty: 0, avgCost: 0 };
      const qtyIn = Number(movement.qtyIn);
      const qtyOut = Number(movement.qtyOut);
      const unitCost = Number(movement.unitCost);
      if (qtyIn > 0) {
        const newQty = state.qty + qtyIn;
        if (movement.sourceType === "ADJUSTMENT") {
          state.avgCost = unitCost;
        } else if (movement.sourceType === "PURCHASE") {
          state.avgCost = newQty > 0 ? (state.qty * state.avgCost + qtyIn * unitCost) / newQty : unitCost;
        } else if (movement.sourceType === "TRANSFER" && state.qty <= 0) {
          state.avgCost = unitCost;
        }
        state.qty = newQty;
      }
      if (movement.sourceType === "ADJUSTMENT" && qtyOut > 0) state.avgCost = unitCost;
      if (qtyOut > 0) state.qty -= qtyOut;
      states.set(key, state);
    }
    for (const group of stockGroups) {
      const key = `${group.warehouseId}\u0000${group.productId}`;
      const state = states.get(key);
      const currentStock = stockByKey.get(key);
      const qtyAfterDelete = Number(currentStock?.qtyOnHand ?? 0) - group.qty;
      rebuiltAvgCosts.set(
        key,
        state ? state.avgCost : qtyAfterDelete <= 0.000001 ? 0 : Number(currentStock?.avgCost ?? 0)
      );
    }
  }

  const d1 = getD1Binding();
  if (d1) {
    const statements: D1Statement[] = [];
    // Guard that every selected record still exists in this company at commit time.
    const invoiceTable = kind === "sales" ? "SalesInvoice" : "PurchaseInvoice";
    const documentNumberColumn = kind === "sales" ? "invoiceNo" : "billNo";
    for (const invoice of invoices) {
      statements.push(sqlStatement(d1,
        `INSERT INTO "${invoiceTable}" ("id","companyId","${documentNumberColumn}","contactId","transDate","dueDate") SELECT ?,NULL,NULL,NULL,NULL,NULL WHERE NOT EXISTS (SELECT 1 FROM "${invoiceTable}" WHERE "id"=? AND "companyId"=?)`,
        [invoice.id, invoice.id, companyId]));
    }
    // Guard stock rows and prevent deleting a buy if its quantity is no longer on hand.
    for (const group of stockGroups) {
      const key = `${group.warehouseId}\u0000${group.productId}`;
      statements.push(sqlStatement(d1,
        `INSERT INTO "WarehouseStock" ("id","warehouseId","productId","qtyOnHand","avgCost") SELECT ?,?,?,NULL,0 WHERE NOT EXISTS (SELECT 1 FROM "WarehouseStock" WHERE "warehouseId"=? AND "productId"=?)`,
        [`guard-${crypto.randomUUID()}`, group.warehouseId, group.productId, group.warehouseId, group.productId]));
      const arithmetic = kind === "sales"
        ? `"qtyOnHand" + ?`
        : `CASE WHEN "qtyOnHand" + 0.000001 >= ? THEN "qtyOnHand" - ? ELSE NULL END`;
      const values = kind === "sales" ? [group.qty] : [group.qty, group.qty];
      const avgCost = rebuiltAvgCosts.get(key);
      statements.push(sqlStatement(d1,
        `UPDATE "WarehouseStock" SET "qtyOnHand"=${arithmetic}${avgCost === undefined ? "" : ", \"avgCost\"=?"} WHERE "warehouseId"=? AND "productId"=?`,
        [...values, ...(avgCost === undefined ? [] : [avgCost]), group.warehouseId, group.productId]));
    }
    // If a payment acquired a new external allocation since preflight, abort the batch.
    for (const paymentId of paymentIds) {
      statements.push(sqlStatement(d1,
        `INSERT INTO "Payment" ("id","companyId","paymentNo","direction","contactId","cashAccountId","paymentDate","amount") SELECT ?,NULL,NULL,NULL,NULL,NULL,NULL,NULL WHERE EXISTS (SELECT 1 FROM "PaymentAllocation" WHERE "paymentId"=? AND NOT ("targetType"=? AND "targetId" IN (${ids.map(() => "?").join(",")})))`,
        [paymentId, paymentId, targetType, ...ids]));
    }
    statements.push(sqlStatement(d1,
      `DELETE FROM "StockMovement" WHERE "sourceType"=? AND "sourceId" IN (${ids.map(() => "?").join(",")})`,
      [movementType, ...ids]));
    if (journalIds.length) {
      statements.push(sqlStatement(d1, `DELETE FROM "JournalEntry" WHERE "id" IN (${journalIds.map(() => "?").join(",")}) AND "companyId"=?`, [...journalIds, companyId]));
    }
    if (paymentIds.length) {
      statements.push(sqlStatement(d1, `DELETE FROM "Payment" WHERE "id" IN (${paymentIds.map(() => "?").join(",")}) AND "companyId"=?`, [...paymentIds, companyId]));
    }
    statements.push(sqlStatement(d1,
      `DELETE FROM "${invoiceTable}" WHERE "id" IN (${ids.map(() => "?").join(",")}) AND "companyId"=?`,
      [...ids, companyId]));
    const results = await d1.batch(statements);
    if (results.some((result) => result.success === false)) {
      throw new Error("Database menolak penghapusan. Tidak ada transaksi yang berubah.");
    }
  } else {
    await prisma.$transaction(async (tx) => {
      for (const group of stockGroups) {
        const key = `${group.warehouseId}\u0000${group.productId}`;
        const updated = await tx.warehouseStock.updateMany({
          where: {
            warehouseId: group.warehouseId,
            productId: group.productId,
            ...(kind === "purchase" ? { qtyOnHand: { gte: group.qty } } : {}),
          },
          data: {
            qtyOnHand: kind === "sales" ? { increment: group.qty } : { decrement: group.qty },
            ...(rebuiltAvgCosts.has(key) ? { avgCost: rebuiltAvgCosts.get(key)! } : {}),
          },
        });
        if (updated.count !== 1) throw new Error("Stok berubah saat proses berlangsung. Tidak ada transaksi yang dihapus.");
      }
      await tx.stockMovement.deleteMany({ where: { sourceType: movementType, sourceId: { in: ids } } });
      if (journalIds.length) await tx.journalEntry.deleteMany({ where: { id: { in: journalIds }, companyId } });
      if (paymentIds.length) await tx.payment.deleteMany({ where: { id: { in: paymentIds }, companyId } });
      if (kind === "sales") {
        const deleted = await tx.salesInvoice.deleteMany({ where: { id: { in: ids }, companyId } });
        if (deleted.count !== ids.length) throw new Error("Daftar penjualan berubah saat proses berlangsung.");
      } else {
        const deleted = await tx.purchaseInvoice.deleteMany({ where: { id: { in: ids }, companyId } });
        if (deleted.count !== ids.length) throw new Error("Daftar pembelian berubah saat proses berlangsung.");
      }
    });
  }

  return { deletedCount: invoices.length, documentNumbers: invoices.map((invoice) => invoice.documentNo) };
}
