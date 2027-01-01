import { prisma } from "@/lib/prisma";
import { getNextDocNumber } from "@/lib/accounting";
import { getChannelSettings } from "@/lib/channel-settings-server";
import {
  executeD1Batch,
  getD1Database,
  getNextD1DocNumber,
  prepareD1Statement,
} from "@/lib/d1-batch";
import { getOwnActiveShift } from "@/lib/pos-shift";
import { expandRecipeItems, resolveStockUnitCost } from "@/lib/recipe-expansion";
import { getLatestPurchaseCosts } from "@/lib/stock-cost";
import {
  assertCanVoidPosTransaction,
  assertVoidReason,
  isBalanced,
  isSelfOrderTransaction,
  PosVoidError,
  reverseJournalLines,
  type PosVoidActor,
} from "@/lib/pos-void-core";

// Batal transaksi POS dengan jurnal PEMBALIK (jurnal asli tetap POSTED,
// pembalik POSTED mengkredit kas/piutang dan mendebit penjualan/HPP
// terbalik), stok kembali, status invoice VOID (offline) atau rekap
// channel dikurangi (online), dan AuditLog deterministik sebagai
// penanda void + kunci idempoten (PK audit = pos-void-{id}, batch
// kedua gagal utuh). Semua tulisan satu batch D1; lokal SQLite satu
// transaksi Prisma. Tanpa polling, tanpa request tambahan di klien.

export interface VoidActor extends PosVoidActor {
  companyId: string;
  name: string;
}

interface SqlStatement {
  sql: string;
  values: unknown[];
}

async function executeStatements(statements: SqlStatement[]): Promise<void> {
  const db = getD1Database();
  if (db) {
    await executeD1Batch(
      db,
      statements.map((s) => prepareD1Statement(db, s.sql, s.values)),
      "Gagal membatalkan transaksi. Tidak ada data yang diubah.",
    );
    return;
  }
  await prisma.$transaction(async (tx: { $executeRawUnsafe: (sql: string, ...values: unknown[]) => Promise<unknown> }) => {
    for (const s of statements) {
      await tx.$executeRawUnsafe(s.sql, ...s.values);
    }
  });
}

async function nextJournalNo(companyId: string): Promise<string> {
  const db = getD1Database();
  return db ? getNextD1DocNumber(db, companyId, "JRN") : getNextDocNumber(companyId, "JRN");
}

function journalStatements(input: {
  companyId: string;
  entryNo: string;
  memo: string;
  sourceId: string;
  lines: ReturnType<typeof reverseJournalLines>;
  nowIso: string;
}): SqlStatement[] {
  const journalId = crypto.randomUUID();
  return [
    {
      sql: `INSERT INTO "JournalEntry" ("id","companyId","entryNo","transDate","memo","sourceType","sourceId","status","isDemoData","createdAt","updatedAt") VALUES (?,?,?,?,?,'SALE_VOID',?,'POSTED',0,?,?)`,
      values: [journalId, input.companyId, input.entryNo, input.nowIso, input.memo, input.sourceId, input.nowIso, input.nowIso],
    },
    ...input.lines.map((line) => ({
      sql: `INSERT INTO "JournalLine" ("id","journalEntryId","accountId","contactId","debit","credit","description") VALUES (?,?,?,?,?,?,?)`,
      values: [crypto.randomUUID(), journalId, line.accountId, line.contactId, line.debit, line.credit, line.description],
    })),
  ];
}

function stockReturnStatements(input: {
  warehouseId: string;
  productId: string;
  qty: number;
  unitCost: number;
  sourceId: string;
  nowIso: string;
}): SqlStatement[] {
  if (!(input.qty > 0)) return [];
  return [
    {
      sql: `INSERT INTO "WarehouseStock" ("id","warehouseId","productId","qtyOnHand","avgCost") VALUES (?,?,?,?,?) ON CONFLICT ("warehouseId","productId") DO UPDATE SET "qtyOnHand"="WarehouseStock"."qtyOnHand"+excluded."qtyOnHand"`,
      values: [crypto.randomUUID(), input.warehouseId, input.productId, input.qty, input.unitCost],
    },
    {
      sql: `INSERT INTO "StockMovement" ("id","warehouseId","productId","sourceType","sourceId","qtyIn","qtyOut","unitCost","movementDate") VALUES (?,?,?,'SALE_VOID',?,?,0,?,?)`,
      values: [crypto.randomUUID(), input.warehouseId, input.productId, input.sourceId, input.qty, input.unitCost, input.nowIso],
    },
  ];
}

export async function voidPosTransaction(input: {
  actor: VoidActor;
  transactionId: string;
  reason: unknown;
}): Promise<{
  alreadyVoided: boolean;
  transactionNo: string;
  invoiceNo: string | null;
  channelId: string;
  grandTotal: number;
  reason: string;
}> {
  const reason = assertVoidReason(input.reason);
  const { actor } = input;
  const tx = await prisma.posTransaction.findFirst({
    where: { id: input.transactionId, companyId: actor.companyId },
    include: {
      invoice: {
        select: {
          id: true, invoiceNo: true, status: true, grandTotal: true,
          paidAmount: true, balanceDue: true, journalEntryId: true,
        },
      },
    },
  });
  if (!tx) throw new PosVoidError("Transaksi tidak ditemukan.", 404);

  const existingAudit = await prisma.auditLog.findFirst({
    where: {
      companyId: actor.companyId,
      auditableType: "PosTransaction",
      auditableId: tx.id,
      action: "VOID",
    },
    select: { id: true, summary: true },
  });
  const result = {
    transactionNo: tx.transactionNo,
    invoiceNo: tx.invoice?.invoiceNo ?? null,
    channelId: tx.channelId,
    grandTotal: Number(tx.grandTotal),
    reason,
  };
  if (existingAudit) return { alreadyVoided: true, ...result };
  if (tx.invoice?.status === "VOID" && tx.channelId === "offline") {
    return { alreadyVoided: true, ...result };
  }

  const isOnline = tx.channelId !== "offline";
  if (isOnline && tx.invoice && Number(tx.invoice.paidAmount) > 0.01) {
    throw new PosVoidError(
      "Rekap channel ini sudah ada pembayaran/piutang terbayar. Pembatalan harus dikoreksi Owner di Kas & Bank dulu.",
      409,
    );
  }

  let selfOrder: { id: string; status: string } | null = null;
  if (isSelfOrderTransaction(tx)) {
    const orderId = tx.clientMutationId!.slice("self-order-".length);
    const rows = await prisma.$queryRawUnsafe<Array<{ id: string; status: string }>>(
      `SELECT "id","status" FROM "self_orders" WHERE "id"=? AND "companyId"=?`,
      orderId,
      actor.companyId,
    ).catch(() => []);
    selfOrder = rows[0] ?? null;
  }

  const activeShift = actor.isOwner
    ? null
    : await getOwnActiveShift(actor.companyId, actor.userId);
  assertCanVoidPosTransaction({
    actor,
    transaction: tx,
    activeShiftId: activeShift?.status === "OPEN" ? activeShift.id : null,
    selfOrderStatus: selfOrder?.status ?? null,
  });

  const company = await prisma.company.findUnique({
    where: { id: actor.companyId },
    select: { lockDate: true },
  });
  const now = new Date();
  if (company?.lockDate && now <= company.lockDate) {
    throw new PosVoidError("Tanggal pembatalan berada pada periode yang sudah dikunci (Lock Date).", 409);
  }
  const nowIso = now.toISOString();

  // Jurnal asli transaksi ini: memo checkout memuat nomor KSR.
  const memoPattern = new RegExp(`${tx.transactionNo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9])`);
  const journals = (
    await prisma.journalEntry.findMany({
      where: {
        companyId: actor.companyId,
        status: "POSTED",
        sourceType: "SALE",
        memo: { contains: tx.transactionNo },
      },
      include: { lines: true },
      orderBy: { createdAt: "asc" },
    })
  ).filter((j: { memo: string }) => memoPattern.test(j.memo) && !j.memo.startsWith("Pembatalan"));

  const statements: SqlStatement[] = [
    {
      sql: `INSERT INTO "AuditLog" ("id","companyId","userId","action","auditableType","auditableId","summary","createdAt") VALUES (?,?,?,'VOID','PosTransaction',?,?,?)`,
      values: [
        `pos-void-${tx.id}`,
        actor.companyId,
        actor.userId,
        tx.id,
        `${tx.transactionNo} (${tx.channelName}) dibatalkan oleh ${actor.name}. Alasan: ${reason}`,
        nowIso,
      ],
    },
  ];

  for (const journal of journals) {
    const lines = reverseJournalLines(journal.lines, tx.transactionNo);
    if (!isBalanced(lines)) continue;
    statements.push(
      ...journalStatements({
        companyId: actor.companyId,
        entryNo: await nextJournalNo(actor.companyId),
        memo: `Pembatalan ${tx.transactionNo} — ${journal.memo}. Alasan: ${reason}`,
        sourceId: tx.id,
        lines,
        nowIso,
      }),
    );
  }

  // Stok kembali. Offline/self order: movement SALE faktur ini persis
  // milik transaksi ini. Online: movement rekap tercampur transaksi
  // lain, jadi qty dihitung ulang dari item + resep sekarang.
  if (!isOnline && tx.invoiceId) {
    const movements = await prisma.stockMovement.findMany({
      where: { sourceType: "SALE", sourceId: tx.invoiceId },
    });
    const grouped = new Map<string, { warehouseId: string; productId: string; qty: number; unitCost: number }>();
    for (const m of movements) {
      const key = `${m.warehouseId}\u0000${m.productId}\u0000${Number(m.unitCost)}`;
      const row = grouped.get(key) ?? {
        warehouseId: m.warehouseId,
        productId: m.productId,
        qty: 0,
        unitCost: Number(m.unitCost),
      };
      row.qty += Number(m.qtyOut) - Number(m.qtyIn);
      grouped.set(key, row);
    }
    for (const row of grouped.values()) {
      statements.push(...stockReturnStatements({ ...row, sourceId: tx.id, nowIso }));
    }
  } else if (isOnline) {
    let items: Array<{ productId?: string | null; qty: unknown }> = [];
    try {
      const parsed: unknown = JSON.parse(tx.itemsJson);
      if (Array.isArray(parsed)) items = parsed as typeof items;
    } catch {
      items = [];
    }
    const [settings, warehouse] = await Promise.all([
      getChannelSettings(actor.companyId),
      prisma.warehouse.findFirst({
        where: { companyId: actor.companyId, isDefault: true },
        select: { id: true },
      }),
    ]);
    if (warehouse && items.length > 0) {
      const deductions = expandRecipeItems(items, settings.recipes ?? {});
      const ids = [...deductions.keys()];
      const [products, stocks, latestCosts] = await Promise.all([
        prisma.product.findMany({
          where: { id: { in: ids }, companyId: actor.companyId },
          select: { id: true, trackInventory: true, buyPrice: true },
        }),
        prisma.warehouseStock.findMany({
          where: { warehouseId: warehouse.id, productId: { in: ids } },
          select: { productId: true, avgCost: true },
        }),
        getLatestPurchaseCosts(warehouse.id, ids),
      ]);
      const productMap = new Map<string, { id: string; trackInventory: boolean; buyPrice: unknown }>(products.map((p: { id: string; trackInventory: boolean; buyPrice: unknown }) => [p.id, p]));
      const stockMap = new Map<string, number>(stocks.map((s: { productId: string; avgCost: unknown }) => [s.productId, Number(s.avgCost)]));
      for (const [productId, qty] of deductions) {
        const product = productMap.get(productId);
        if (!product?.trackInventory) continue;
        const unitCost = resolveStockUnitCost({
          avgCost: stockMap.get(productId),
          latestPurchaseCost: latestCosts.get(productId),
          buyPrice: Number(product.buyPrice),
          conversionFactor: settings.unitConversions?.[productId]?.conversionFactor,
        });
        statements.push(
          ...stockReturnStatements({
            warehouseId: warehouse.id,
            productId,
            qty,
            unitCost,
            sourceId: tx.id,
            nowIso,
          }),
        );
      }
    }
  }

  if (tx.invoiceId && tx.invoice) {
    if (isOnline) {
      const remaining = Number(tx.invoice.grandTotal) - Number(tx.grandTotal);
      statements.push({
        sql: `DELETE FROM "SalesInvoiceItem" WHERE "salesInvoiceId"=? AND "description" LIKE ?`,
        values: [tx.invoiceId, `${tx.transactionNo} • %`],
      });
      if (remaining <= 0.01) {
        statements.push({
          sql: `UPDATE "SalesInvoice" SET "status"='VOID',"subtotal"=0,"grandTotal"=0,"paidAmount"=0,"balanceDue"=0 WHERE "id"=? AND "companyId"=?`,
          values: [tx.invoiceId, actor.companyId],
        });
      } else {
        statements.push({
          sql: `UPDATE "SalesInvoice" SET "subtotal"=MAX(0,"subtotal"-?),"grandTotal"=MAX(0,"grandTotal"-?),"balanceDue"=MAX(0,"balanceDue"-?) WHERE "id"=? AND "companyId"=?`,
          values: [Number(tx.grandTotal), Number(tx.grandTotal), Number(tx.grandTotal), tx.invoiceId, actor.companyId],
        });
      }
    } else {
      statements.push({
        sql: `UPDATE "SalesInvoice" SET "status"='VOID',"paidAmount"=0,"balanceDue"=0 WHERE "id"=? AND "companyId"=?`,
        values: [tx.invoiceId, actor.companyId],
      });
      statements.push({
        sql: `INSERT INTO "AuditLog" ("id","companyId","userId","action","auditableType","auditableId","summary","createdAt") VALUES (?,?,?,'VOID','SalesInvoice',?,?,?) ON CONFLICT ("id") DO NOTHING`,
        values: [
          `sales-void-${tx.invoiceId}`,
          actor.companyId,
          actor.userId,
          tx.invoiceId,
          `${tx.invoice.invoiceNo} (${tx.transactionNo}) dibatalkan oleh ${actor.name}. Alasan: ${reason}`,
          nowIso,
        ],
      });
    }
  }

  if (selfOrder) {
    statements.push({
      sql: `UPDATE "self_orders" SET "status"='DITOLAK',"rejectReason"=?,"updatedAt"=? WHERE "id"=? AND "companyId"=?`,
      values: [reason, nowIso, selfOrder.id, actor.companyId],
    });
  }

  await executeStatements(statements);
  return { alreadyVoided: false, ...result };
}

/** Void tagihan manual (tanpa PosTransaction) — Owner saja. */
export async function voidManualSalesInvoice(input: {
  actor: VoidActor;
  invoiceId: string;
  reason: unknown;
}): Promise<{ alreadyVoided: boolean; invoiceNo: string }> {
  const reason = assertVoidReason(input.reason);
  const { actor } = input;
  if (!actor.isOwner) {
    throw new PosVoidError("Tagihan manual hanya bisa dibatalkan Owner.", 403);
  }
  const invoice = await prisma.salesInvoice.findFirst({
    where: { id: input.invoiceId, companyId: actor.companyId },
    include: { posTransactions: { select: { id: true, transactionNo: true } } },
  });
  if (!invoice) throw new PosVoidError("Tagihan tidak ditemukan.", 404);
  if (invoice.posTransactions.length > 1) {
    throw new PosVoidError(
      "Invoice rekap channel berisi banyak transaksi. Batalkan per transaksi dari Penjualan per Channel.",
      409,
    );
  }
  if (invoice.posTransactions.length === 1) {
    const voided = await voidPosTransaction({
      actor,
      transactionId: invoice.posTransactions[0].id,
      reason,
    });
    return { alreadyVoided: voided.alreadyVoided, invoiceNo: invoice.invoiceNo };
  }
  if (invoice.status === "VOID") return { alreadyVoided: true, invoiceNo: invoice.invoiceNo };

  const now = new Date();
  const nowIso = now.toISOString();
  const allocations = await prisma.paymentAllocation.findMany({
    where: { targetType: "SALES_INVOICE", targetId: invoice.id },
    select: { payment: { select: { journalEntryId: true } } },
  });
  const journalIds = [
    ...(invoice.journalEntryId ? [invoice.journalEntryId] : []),
    ...allocations
      .map((a: { payment: { journalEntryId: string | null } }) => a.payment.journalEntryId)
      .filter((id: string | null): id is string => Boolean(id)),
  ];
  const journals = await prisma.journalEntry.findMany({
    where: {
      companyId: actor.companyId,
      status: "POSTED",
      OR: [
        ...(journalIds.length ? [{ id: { in: [...new Set(journalIds)] } }] : []),
        { sourceType: "SALES_INVOICE", sourceId: invoice.id },
      ],
    },
    include: { lines: true },
  });

  const statements: SqlStatement[] = [
    {
      sql: `INSERT INTO "AuditLog" ("id","companyId","userId","action","auditableType","auditableId","summary","createdAt") VALUES (?,?,?,'VOID','SalesInvoice',?,?,?)`,
      values: [
        `sales-void-${invoice.id}`,
        actor.companyId,
        actor.userId,
        invoice.id,
        `${invoice.invoiceNo} dibatalkan oleh ${actor.name}. Alasan: ${reason}`,
        nowIso,
      ],
    },
  ];
  for (const journal of journals) {
    const lines = reverseJournalLines(journal.lines, invoice.invoiceNo);
    if (!isBalanced(lines)) continue;
    statements.push(
      ...journalStatements({
        companyId: actor.companyId,
        entryNo: await nextJournalNo(actor.companyId),
        memo: `Pembatalan ${invoice.invoiceNo} — ${journal.memo}. Alasan: ${reason}`,
        sourceId: invoice.id,
        lines,
        nowIso,
      }),
    );
  }
  const movements = await prisma.stockMovement.findMany({
    where: { sourceType: "SALE", sourceId: invoice.id },
  });
  for (const m of movements) {
    statements.push(
      ...stockReturnStatements({
        warehouseId: m.warehouseId,
        productId: m.productId,
        qty: Number(m.qtyOut) - Number(m.qtyIn),
        unitCost: Number(m.unitCost),
        sourceId: invoice.id,
        nowIso,
      }),
    );
  }
  statements.push({
    sql: `UPDATE "SalesInvoice" SET "status"='VOID',"paidAmount"=0,"balanceDue"=0 WHERE "id"=? AND "companyId"=?`,
    values: [invoice.id, actor.companyId],
  });
  await executeStatements(statements);
  return { alreadyVoided: false, invoiceNo: invoice.invoiceNo };
}
