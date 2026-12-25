import { prisma } from "@/lib/prisma";
import { getNextDocNumber } from "@/lib/accounting";
import { executeD1Batch, getD1Database, prepareD1Statement } from "@/lib/d1-batch";
import { createPurchaseBillDoc, createSalesInvoiceDoc } from "@/lib/document-create";
import { getProductImagesBucket } from "@/lib/product-images";
import { validateAttachment } from "@/lib/payment-extras";
import {
  FLOW_CONFIG,
  clampActionQty,
  computeFlowItems,
  deriveFlowStatus,
  flowActions,
  remainingQty,
  type FlowAction,
  type FlowDoc,
  type FlowDocDetail,
  type FlowItem,
  type FlowItemInput,
  type FlowKind,
} from "@/lib/document-flow-core";

export type { FlowDoc, FlowDocDetail } from "@/lib/document-flow-core";

// Server dokumen alur (Penawaran/Pemesanan/Pengiriman/Pesanan
// Pembelian/Pengiriman Pembelian). Tabel runtime CREATE TABLE IF NOT
// EXISTS pola cash_deposits/self_orders — tanpa migrasi manual.
// Satu dokumen = satu batch D1 (doc + item + audit). Jurnal/stok
// hanya saat konversi ke Tagihan lewat document-create (jalur sama
// dengan form Tagihan existing). Penawaran/Pesanan lama di tabel
// SalesQuote/PurchaseOrder disalin sekali ke document_flow (id sama)
// supaya data lama tidak hilang dari daftar baru.

export class FlowError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const CREATE_SQL = [
  `CREATE TABLE IF NOT EXISTS "document_flow" (
    "id" TEXT PRIMARY KEY,
    "companyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "contactName" TEXT,
    "transDate" TEXT NOT NULL,
    "dueDate" TEXT,
    "deliveryDate" TEXT,
    "expiryDate" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "subtotal" REAL NOT NULL DEFAULT 0,
    "discountTotal" REAL NOT NULL DEFAULT 0,
    "taxTotal" REAL NOT NULL DEFAULT 0,
    "grandTotal" REAL NOT NULL DEFAULT 0,
    "paidAmount" REAL NOT NULL DEFAULT 0,
    "dpApplied" REAL NOT NULL DEFAULT 0,
    "reference" TEXT,
    "tag" TEXT,
    "email" TEXT,
    "warehouseId" TEXT,
    "warehouseName" TEXT,
    "salespersonId" TEXT,
    "salespersonName" TEXT,
    "shippingAddress" TEXT,
    "shippingCourier" TEXT,
    "shippingFee" REAL NOT NULL DEFAULT 0,
    "notes" TEXT,
    "terms" TEXT,
    "sourceKind" TEXT,
    "sourceId" TEXT,
    "sourceDocNo" TEXT,
    "convertedDocId" TEXT,
    "convertedDocNo" TEXT,
    "attachmentName" TEXT,
    "attachmentKey" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "document_flow_company_kind_docno" ON "document_flow" ("companyId", "kind", "docNo")`,
  `CREATE INDEX IF NOT EXISTS "document_flow_company_kind_date" ON "document_flow" ("companyId", "kind", "transDate")`,
  `CREATE TABLE IF NOT EXISTS "document_flow_items" (
    "id" TEXT PRIMARY KEY,
    "companyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "productId" TEXT,
    "description" TEXT NOT NULL,
    "qty" REAL NOT NULL DEFAULT 1,
    "unit" TEXT,
    "unitPrice" REAL NOT NULL DEFAULT 0,
    "discountPct" REAL NOT NULL DEFAULT 0,
    "taxRate" REAL NOT NULL DEFAULT 0,
    "lineTotal" REAL NOT NULL DEFAULT 0,
    "tag" TEXT,
    "deliveredQty" REAL NOT NULL DEFAULT 0,
    "invoicedQty" REAL NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS "document_flow_items_doc" ON "document_flow_items" ("docId", "sortOrder")`,
];

let ensurePromise: Promise<void> | null = null;

export function ensureDocumentFlowTables(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      for (const sql of CREATE_SQL) {
        await prisma.$executeRawUnsafe(sql);
      }
      await copyLegacyQuotesAndOrders();
    })().catch((err) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

// Salin sekali data lama SalesQuote/PurchaseOrder (API lama tanpa UI
// item). Cek hitungan dulu: normalnya nol tulisan sesudah salinan
// pertama; INSERT OR IGNORE menjaga id yang sama tidak dobel.
async function copyLegacyQuotesAndOrders(): Promise<void> {
  const counts = (await prisma.$queryRawUnsafe(
    `SELECT
       (SELECT COUNT(*) FROM "SalesQuote") AS quotes,
       (SELECT COUNT(*) FROM "PurchaseOrder") AS orders,
       (SELECT COUNT(*) FROM "document_flow" WHERE "kind" IN ('penawaran','pesanan-pembelian')) AS copied`,
  )) as Array<{ quotes: number; orders: number; copied: number }>;
  const c = counts[0];
  if (!c || (Number(c.quotes) === 0 && Number(c.orders) === 0)) return;
  if (Number(c.copied) >= Number(c.quotes) + Number(c.orders)) return;
  const now = new Date().toISOString();
  await prisma.$executeRawUnsafe(
    `INSERT OR IGNORE INTO "document_flow"
       ("id","companyId","kind","docNo","contactId","transDate","expiryDate","status",
        "subtotal","taxTotal","grandTotal","notes","createdAt","updatedAt")
     SELECT "id","companyId",'penawaran',"docNo","contactId",
        strftime('%Y-%m-%dT%H:%M:%fZ',"transDate"),
        CASE WHEN "expiryDate" IS NULL THEN NULL ELSE strftime('%Y-%m-%dT%H:%M:%fZ',"expiryDate") END,
        CASE "status" WHEN 'DRAFT' THEN 'OPEN' WHEN 'SENT' THEN 'SENT'
             WHEN 'ACCEPTED' THEN 'ACCEPTED' WHEN 'REJECTED' THEN 'REJECTED' ELSE 'OPEN' END,
        CAST("subtotal" AS REAL), CAST("taxTotal" AS REAL), CAST("grandTotal" AS REAL),
        "notes", ?, ?
     FROM "SalesQuote"`,
    now,
    now,
  );
  await prisma.$executeRawUnsafe(
    `INSERT OR IGNORE INTO "document_flow"
       ("id","companyId","kind","docNo","contactId","transDate","status","grandTotal","createdAt","updatedAt")
     SELECT "id","companyId",'pesanan-pembelian',"poNo","contactId",
        strftime('%Y-%m-%dT%H:%M:%fZ',"transDate"), 'OPEN',
        CAST("grandTotal" AS REAL), ?, ?
     FROM "PurchaseOrder"`,
    now,
    now,
  );
}

interface Statement {
  sql: string;
  values: unknown[];
}

// Satu dokumen satu batch: D1 batch bila tersedia (Worker/Pages),
// fallback berurutan untuk dev lokal. Gagal di tengah batch D1 =
// tidak ada yang berubah.
async function runBatch(statements: Statement[], errorMessage: string): Promise<void> {
  const db = getD1Database();
  if (db) {
    await executeD1Batch(
      db,
      statements.map((s) => prepareD1Statement(db, s.sql, s.values)),
      errorMessage,
    );
    return;
  }
  for (const s of statements) {
    await prisma.$executeRawUnsafe(s.sql, ...s.values);
  }
}

type Row = Record<string, unknown>;

function jakartaToday(): string {
  return new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
}

function mapDoc(row: Row, progress?: { itemCount: number; totalQty: number; deliveredQty: number; invoicedQty: number }): FlowDoc {
  const kind = row.kind as FlowKind;
  const itemsForStatus =
    progress && progress.totalQty > 0
      ? [{ qty: progress.totalQty, deliveredQty: progress.deliveredQty, invoicedQty: progress.invoicedQty }]
      : [];
  const doc: FlowDoc = {
    id: String(row.id),
    kind,
    docNo: String(row.docNo),
    contactId: String(row.contactId),
    contactName: (row.contactName as string) ?? null,
    transDate: String(row.transDate),
    dueDate: (row.dueDate as string) ?? null,
    deliveryDate: (row.deliveryDate as string) ?? null,
    expiryDate: (row.expiryDate as string) ?? null,
    status: String(row.status),
    displayStatus: "",
    subtotal: Number(row.subtotal) || 0,
    discountTotal: Number(row.discountTotal) || 0,
    taxTotal: Number(row.taxTotal) || 0,
    grandTotal: Number(row.grandTotal) || 0,
    paidAmount: Number(row.paidAmount) || 0,
    dpApplied: Number(row.dpApplied) || 0,
    reference: (row.reference as string) ?? null,
    tag: (row.tag as string) ?? null,
    email: (row.email as string) ?? null,
    warehouseId: (row.warehouseId as string) ?? null,
    warehouseName: (row.warehouseName as string) ?? null,
    salespersonId: (row.salespersonId as string) ?? null,
    salespersonName: (row.salespersonName as string) ?? null,
    shippingAddress: (row.shippingAddress as string) ?? null,
    shippingCourier: (row.shippingCourier as string) ?? null,
    shippingFee: Number(row.shippingFee) || 0,
    notes: (row.notes as string) ?? null,
    terms: (row.terms as string) ?? null,
    sourceKind: (row.sourceKind as string) ?? null,
    sourceId: (row.sourceId as string) ?? null,
    sourceDocNo: (row.sourceDocNo as string) ?? null,
    convertedDocId: (row.convertedDocId as string) ?? null,
    convertedDocNo: (row.convertedDocNo as string) ?? null,
    attachmentName: (row.attachmentName as string) ?? null,
    createdByName: (row.createdByName as string) ?? null,
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
    itemCount: progress?.itemCount ?? 0,
    totalQty: progress?.totalQty ?? 0,
  };
  doc.displayStatus = deriveFlowStatus(
    { kind, status: doc.status, expiryDate: doc.expiryDate, items: itemsForStatus },
    jakartaToday(),
  );
  return doc;
}

const DOC_COLUMNS = `"id","companyId","kind","docNo","contactId","contactName","transDate","dueDate",
  "deliveryDate","expiryDate","status","subtotal","discountTotal","taxTotal","grandTotal",
  "paidAmount","dpApplied","reference","tag","email","warehouseId","warehouseName",
  "salespersonId","salespersonName","shippingAddress","shippingCourier","shippingFee",
  "notes","terms","sourceKind","sourceId","sourceDocNo","convertedDocId","convertedDocNo",
  "attachmentName","createdByName","createdAt","updatedAt"`;

export async function listFlowDocs(companyId: string, kind: FlowKind): Promise<FlowDoc[]> {
  await ensureDocumentFlowTables();
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT ${DOC_COLUMNS} FROM "document_flow"
     WHERE "companyId" = ? AND "kind" = ?
     ORDER BY "transDate" DESC, "createdAt" DESC LIMIT 200`,
    companyId,
    kind,
  )) as Row[];
  if (rows.length === 0) return [];
  const ids = rows.map((r) => String(r.id));
  const progressRows = (await prisma.$queryRawUnsafe(
    `SELECT "docId", COUNT(*) AS itemCount, COALESCE(SUM("qty"),0) AS totalQty,
            COALESCE(SUM("deliveredQty"),0) AS deliveredQty,
            COALESCE(SUM("invoicedQty"),0) AS invoicedQty
     FROM "document_flow_items" WHERE "docId" IN (${ids.map(() => "?").join(",")})
     GROUP BY "docId"`,
    ...ids,
  )) as Row[];
  const progress = new Map(
    progressRows.map((r) => [
      String(r.docId),
      {
        itemCount: Number(r.itemCount) || 0,
        totalQty: Number(r.totalQty) || 0,
        deliveredQty: Number(r.deliveredQty) || 0,
        invoicedQty: Number(r.invoicedQty) || 0,
      },
    ]),
  );
  return rows.map((r) => mapDoc(r, progress.get(String(r.id))));
}

async function getFlowRow(companyId: string, kind: FlowKind, id: string): Promise<Row | null> {
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT ${DOC_COLUMNS} FROM "document_flow" WHERE "companyId" = ? AND "kind" = ? AND "id" = ? LIMIT 1`,
    companyId,
    kind,
    id,
  )) as Row[];
  return rows[0] ?? null;
}

async function getFlowItems(docId: string): Promise<FlowItem[]> {
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT "id","productId","description","qty","unit","unitPrice","discountPct","taxRate",
            "lineTotal","tag","deliveredQty","invoicedQty"
     FROM "document_flow_items" WHERE "docId" = ? ORDER BY "sortOrder" ASC`,
    docId,
  )) as Row[];
  return rows.map((r) => ({
    id: String(r.id),
    productId: (r.productId as string) ?? null,
    description: String(r.description),
    qty: Number(r.qty) || 0,
    unit: (r.unit as string) || "pcs",
    unitPrice: Number(r.unitPrice) || 0,
    discountPct: Number(r.discountPct) || 0,
    taxRate: Number(r.taxRate) || 0,
    lineTotal: Number(r.lineTotal) || 0,
    tag: (r.tag as string) ?? null,
    deliveredQty: Number(r.deliveredQty) || 0,
    invoicedQty: Number(r.invoicedQty) || 0,
  }));
}

export async function getFlowDoc(
  companyId: string,
  kind: FlowKind,
  id: string,
): Promise<FlowDocDetail | null> {
  await ensureDocumentFlowTables();
  const row = await getFlowRow(companyId, kind, id);
  if (!row) return null;
  const [items, contact, auditRows] = await Promise.all([
    getFlowItems(id),
    prisma.contact.findFirst({
      where: { id: String(row.contactId), companyId },
      select: { id: true, name: true, email: true, phone: true, address: true },
    }),
    prisma.auditLog.findMany({
      where: { companyId, auditableType: `FLOW_${kind}`, auditableId: id },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: { user: { select: { name: true } } },
    }),
  ]);
  const progress = {
    itemCount: items.length,
    totalQty: items.reduce((s: number, i: FlowItem) => s + i.qty, 0),
    deliveredQty: items.reduce((s: number, i: FlowItem) => s + i.deliveredQty, 0),
    invoicedQty: items.reduce((s: number, i: FlowItem) => s + i.invoicedQty, 0),
  };
  const doc = mapDoc(row, progress);
  // Status tampil dari item asli (bukan agregat) untuk detail.
  doc.displayStatus = deriveFlowStatus(
    { kind, status: doc.status, expiryDate: doc.expiryDate, items },
    jakartaToday(),
  );
  return {
    ...doc,
    items,
    contact: contact ?? {
      id: doc.contactId,
      name: doc.contactName ?? "-",
      email: doc.email,
      phone: null,
      address: null,
    },
    audit: auditRows.map((a: {
      id: string; action: string; summary: string | null; createdAt: Date;
      user: { name: string } | null;
    }) => ({
      id: a.id,
      action: a.action,
      summary: a.summary,
      createdAt: a.createdAt.toISOString(),
      userName: a.user?.name ?? null,
    })),
  };
}

export interface FlowDocInput {
  contactId: string;
  transDate: string;
  dueDate?: string | null;
  deliveryDate?: string | null;
  expiryDate?: string | null;
  reference?: string | null;
  tag?: string | null;
  email?: string | null;
  warehouseId?: string | null;
  warehouseName?: string | null;
  salespersonId?: string | null;
  salespersonName?: string | null;
  shippingAddress?: string | null;
  shippingCourier?: string | null;
  shippingFee?: number;
  paidAmount?: number;
  notes?: string | null;
  terms?: string | null;
  items: FlowItemInput[];
}

function validateInput(input: FlowDocInput): void {
  if (!input.contactId) throw new FlowError("Kontak wajib dipilih.");
  if (!input.transDate) throw new FlowError("Tanggal transaksi wajib diisi.");
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new FlowError("Minimal satu item harus diisi.");
  }
  for (const [i, item] of input.items.entries()) {
    if (!item.description?.trim()) throw new FlowError(`Item baris ${i + 1}: deskripsi wajib diisi.`);
    if (!(Number(item.qty) > 0)) throw new FlowError(`Item baris ${i + 1}: kuantitas harus lebih dari 0.`);
    if (Number(item.unitPrice) < 0) throw new FlowError(`Item baris ${i + 1}: harga tidak boleh negatif.`);
  }
}

function auditStatement(
  companyId: string,
  userId: string,
  kind: FlowKind,
  docId: string,
  action: string,
  summary: string,
): Statement {
  return {
    sql: `INSERT INTO "AuditLog" ("id","companyId","userId","action","auditableType","auditableId","summary","createdAt")
          VALUES (?,?,?,?,?,?,?,?)`,
    values: [
      crypto.randomUUID(),
      companyId,
      userId,
      action,
      `FLOW_${kind}`,
      docId,
      summary,
      new Date().toISOString(),
    ],
  };
}

function itemStatements(
  companyId: string,
  kind: FlowKind,
  docId: string,
  items: FlowItem[],
): Statement[] {
  return items.map((item, i) => ({
    sql: `INSERT INTO "document_flow_items"
      ("id","companyId","kind","docId","productId","description","qty","unit","unitPrice",
       "discountPct","taxRate","lineTotal","tag","deliveredQty","invoicedQty","sortOrder")
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    values: [
      crypto.randomUUID(), companyId, kind, docId, item.productId, item.description,
      item.qty, item.unit, item.unitPrice, item.discountPct, item.taxRate,
      item.lineTotal, item.tag, item.deliveredQty, item.invoicedQty, i,
    ],
  }));
}

export async function createFlowDoc(
  companyId: string,
  user: { userId: string; name: string },
  kind: FlowKind,
  input: FlowDocInput,
  source?: { sourceKind: string; sourceId: string; sourceDocNo: string },
): Promise<FlowDocDetail> {
  await ensureDocumentFlowTables();
  validateInput(input);
  const contact = await prisma.contact.findFirst({
    where: { id: input.contactId, companyId },
    select: { id: true, name: true, email: true },
  });
  if (!contact) throw new FlowError("Kontak tidak ditemukan.", 404);

  const cfg = FLOW_CONFIG[kind];
  const { items, subtotal, discountTotal, taxTotal } = computeFlowItems(input.items);
  const shippingFee = Math.max(0, Number(input.shippingFee) || 0);
  const grandTotal = subtotal + taxTotal + shippingFee;
  const docNo = await getNextDocNumber(companyId, cfg.seqType);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  await runBatch(
    [
      {
        sql: `INSERT INTO "document_flow"
          ("id","companyId","kind","docNo","contactId","contactName","transDate","dueDate",
           "deliveryDate","expiryDate","status","subtotal","discountTotal","taxTotal","grandTotal",
           "paidAmount","reference","tag","email","warehouseId","warehouseName",
           "salespersonId","salespersonName","shippingAddress","shippingCourier","shippingFee",
           "notes","terms","sourceKind","sourceId","sourceDocNo","createdById","createdByName",
           "createdAt","updatedAt")
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        values: [
          id, companyId, kind, docNo, contact.id, contact.name, input.transDate,
          input.dueDate || null, input.deliveryDate || null, input.expiryDate || null,
          "OPEN", subtotal, discountTotal, taxTotal, grandTotal,
          Math.max(0, Number(input.paidAmount) || 0),
          input.reference?.trim() || null, input.tag?.trim() || null,
          input.email?.trim() || contact.email || null,
          input.warehouseId || null, input.warehouseName || null,
          input.salespersonId || null, input.salespersonName || null,
          input.shippingAddress?.trim() || null, input.shippingCourier?.trim() || null,
          shippingFee, input.notes?.trim() || null, input.terms?.trim() || null,
          source?.sourceKind ?? null, source?.sourceId ?? null, source?.sourceDocNo ?? null,
          user.userId, user.name, now, now,
        ],
      },
      ...itemStatements(companyId, kind, id, items),
      auditStatement(companyId, user.userId, kind, id, "CREATE", `${cfg.docLabel} ${docNo} dibuat oleh ${user.name}.`),
    ],
    `Gagal menyimpan ${cfg.docLabel}. Tidak ada data yang diubah.`,
  );

  const doc = await getFlowDoc(companyId, kind, id);
  if (!doc) throw new FlowError("Dokumen tersimpan tetapi gagal dibaca ulang.", 500);
  return doc;
}

export async function updateFlowDoc(
  companyId: string,
  user: { userId: string; name: string },
  kind: FlowKind,
  id: string,
  input: FlowDocInput,
): Promise<FlowDocDetail> {
  await ensureDocumentFlowTables();
  const existing = await getFlowDoc(companyId, kind, id);
  if (!existing) throw new FlowError("Dokumen tidak ditemukan.", 404);
  if (existing.displayStatus === "VOID") throw new FlowError("Dokumen Void tidak bisa diubah.");
  validateInput(input);
  const contact = await prisma.contact.findFirst({
    where: { id: input.contactId, companyId },
    select: { id: true, name: true, email: true },
  });
  if (!contact) throw new FlowError("Kontak tidak ditemukan.", 404);

  const { items, subtotal, discountTotal, taxTotal } = computeFlowItems(input.items);
  // Progres kirim/tagih per baris dipertahankan berdasarkan urutan
  // baris yang sama; qty baru tidak boleh di bawah yang sudah jalan.
  const merged = items.map((item, i) => {
    const prev = existing.items[i];
    const deliveredQty = prev?.deliveredQty ?? 0;
    const invoicedQty = prev?.invoicedQty ?? 0;
    if (item.qty < Math.max(deliveredQty, invoicedQty)) {
      throw new FlowError(
        `Item baris ${i + 1}: kuantitas tidak boleh kurang dari yang sudah dikirim/ditagih (${Math.max(deliveredQty, invoicedQty)}).`,
      );
    }
    return { ...item, deliveredQty, invoicedQty };
  });
  const shippingFee = Math.max(0, Number(input.shippingFee) || 0);
  const grandTotal = subtotal + taxTotal + shippingFee;
  const now = new Date().toISOString();

  await runBatch(
    [
      {
        sql: `UPDATE "document_flow" SET
          "contactId" = ?, "contactName" = ?, "transDate" = ?, "dueDate" = ?,
          "deliveryDate" = ?, "expiryDate" = ?, "subtotal" = ?, "discountTotal" = ?,
          "taxTotal" = ?, "grandTotal" = ?, "paidAmount" = ?, "reference" = ?, "tag" = ?,
          "email" = ?, "warehouseId" = ?, "warehouseName" = ?, "salespersonId" = ?,
          "salespersonName" = ?, "shippingAddress" = ?, "shippingCourier" = ?,
          "shippingFee" = ?, "notes" = ?, "terms" = ?, "updatedAt" = ?
          WHERE "companyId" = ? AND "kind" = ? AND "id" = ?`,
        values: [
          contact.id, contact.name, input.transDate, input.dueDate || null,
          input.deliveryDate || null, input.expiryDate || null, subtotal, discountTotal,
          taxTotal, grandTotal, Math.max(0, Number(input.paidAmount) || 0),
          input.reference?.trim() || null, input.tag?.trim() || null,
          input.email?.trim() || contact.email || null,
          input.warehouseId || null, input.warehouseName || null,
          input.salespersonId || null, input.salespersonName || null,
          input.shippingAddress?.trim() || null, input.shippingCourier?.trim() || null,
          shippingFee, input.notes?.trim() || null, input.terms?.trim() || null, now,
          companyId, kind, id,
        ],
      },
      { sql: `DELETE FROM "document_flow_items" WHERE "docId" = ?`, values: [id] },
      ...itemStatements(companyId, kind, id, merged),
      auditStatement(companyId, user.userId, kind, id, "UPDATE", `${FLOW_CONFIG[kind].docLabel} ${existing.docNo} diubah oleh ${user.name}.`),
    ],
    "Gagal menyimpan perubahan. Tidak ada data yang diubah.",
  );

  const doc = await getFlowDoc(companyId, kind, id);
  if (!doc) throw new FlowError("Dokumen gagal dibaca ulang.", 500);
  return doc;
}

export interface FlowActionResult {
  doc: FlowDocDetail;
  created?: { kind: string; id: string; docNo: string; path: string };
  message: string;
}

const STATUS_BY_ACTION: Partial<Record<FlowAction, string>> = {
  "tandai-terkirim": "SHIPPED",
  diterima: "ACCEPTED",
  ditolak: "REJECTED",
  selesai: "DONE",
  tutup: "CLOSED",
  void: "VOID",
};

export async function runFlowAction(
  companyId: string,
  user: { userId: string; name: string },
  kind: FlowKind,
  id: string,
  action: FlowAction,
  quantities?: Record<string, number>,
): Promise<FlowActionResult> {
  await ensureDocumentFlowTables();
  const doc = await getFlowDoc(companyId, kind, id);
  if (!doc) throw new FlowError("Dokumen tidak ditemukan.", 404);
  if (!flowActions(kind, doc.displayStatus).includes(action)) {
    throw new FlowError(`Aksi ini tidak tersedia untuk status ${doc.displayStatus}.`);
  }
  const cfg = FLOW_CONFIG[kind];
  const now = new Date().toISOString();

  // --- Aksi status sederhana ---
  const targetStatus = STATUS_BY_ACTION[action];
  if (targetStatus) {
    // Penawaran "Tandai Terkirim" = SENT, bukan SHIPPED.
    const status = kind === "penawaran" && action === "tandai-terkirim" ? "SENT" : targetStatus;
    await runBatch(
      [
        {
          sql: `UPDATE "document_flow" SET "status" = ?, "updatedAt" = ? WHERE "companyId" = ? AND "kind" = ? AND "id" = ?`,
          values: [status, now, companyId, kind, id],
        },
        auditStatement(companyId, user.userId, kind, id, action === "void" ? "VOID" : "UPDATE",
          `${cfg.docLabel} ${doc.docNo} ditandai ${status} oleh ${user.name}.`),
      ],
      "Gagal mengubah status dokumen.",
    );
    const fresh = await getFlowDoc(companyId, kind, id);
    return { doc: fresh ?? doc, message: `Status ${doc.docNo} diperbarui.` };
  }

  // --- Duplikat ---
  if (action === "duplikat") {
    const copy = await createFlowDoc(companyId, user, kind, {
      contactId: doc.contactId,
      transDate: jakartaToday(),
      dueDate: doc.dueDate,
      deliveryDate: doc.deliveryDate,
      expiryDate: doc.expiryDate,
      reference: doc.reference,
      tag: doc.tag,
      email: doc.email,
      warehouseId: doc.warehouseId,
      warehouseName: doc.warehouseName,
      salespersonId: doc.salespersonId,
      salespersonName: doc.salespersonName,
      shippingAddress: doc.shippingAddress,
      shippingCourier: doc.shippingCourier,
      shippingFee: doc.shippingFee,
      paidAmount: 0,
      notes: doc.notes,
      terms: doc.terms,
      items: doc.items.map((i) => ({ ...i })),
    }, { sourceKind: kind, sourceId: doc.id, sourceDocNo: doc.docNo });
    return {
      doc: copy,
      created: { kind, id: copy.id, docNo: copy.docNo, path: `${cfg.basePath}/${copy.id}` },
      message: `Duplikat ${copy.docNo} dibuat dari ${doc.docNo}.`,
    };
  }

  // --- Penawaran -> Pemesanan ---
  if (action === "konversi-pemesanan") {
    const order = await createFlowDoc(companyId, user, "pemesanan", {
      contactId: doc.contactId,
      transDate: jakartaToday(),
      deliveryDate: doc.deliveryDate,
      reference: doc.reference,
      tag: doc.tag,
      email: doc.email,
      warehouseId: doc.warehouseId,
      warehouseName: doc.warehouseName,
      salespersonId: doc.salespersonId,
      salespersonName: doc.salespersonName,
      shippingAddress: doc.shippingAddress,
      shippingCourier: doc.shippingCourier,
      shippingFee: doc.shippingFee,
      notes: doc.notes,
      terms: doc.terms,
      items: doc.items.map((i) => ({ ...i })),
    }, { sourceKind: kind, sourceId: doc.id, sourceDocNo: doc.docNo });
    await runBatch(
      [
        {
          sql: `UPDATE "document_flow" SET "status" = 'ACCEPTED', "convertedDocId" = ?, "convertedDocNo" = ?, "updatedAt" = ?
                WHERE "companyId" = ? AND "kind" = ? AND "id" = ?`,
          values: [order.id, order.docNo, now, companyId, kind, id],
        },
        auditStatement(companyId, user.userId, kind, id, "UPDATE",
          `${cfg.docLabel} ${doc.docNo} dikonversi menjadi Pemesanan ${order.docNo} oleh ${user.name}.`),
      ],
      "Pemesanan dibuat tetapi penanda konversi gagal disimpan.",
    );
    const fresh = await getFlowDoc(companyId, kind, id);
    return {
      doc: fresh ?? doc,
      created: { kind: "pemesanan", id: order.id, docNo: order.docNo, path: `/penjualan/pemesanan/${order.id}` },
      message: `Pemesanan ${order.docNo} dibuat dari penawaran ${doc.docNo}.`,
    };
  }

  // --- Pemesanan/Pesanan Pembelian -> Pengiriman (boleh sebagian) ---
  if (action === "buat-pengiriman") {
    const targetKind: FlowKind = kind === "pemesanan" ? "pengiriman" : "pengiriman-pembelian";
    const picked = doc.items
      .map((item) => ({
        item,
        qty: clampActionQty(quantities?.[item.id ?? ""], remainingQty(item.qty, item.deliveredQty)),
      }))
      .filter((p) => p.qty > 0);
    if (picked.length === 0) {
      throw new FlowError("Semua item sudah dikirim/diterima penuh. Tidak ada sisa untuk pengiriman baru.");
    }
    const delivery = await createFlowDoc(companyId, user, targetKind, {
      contactId: doc.contactId,
      transDate: jakartaToday(),
      deliveryDate: doc.deliveryDate,
      reference: doc.docNo,
      tag: doc.tag,
      email: doc.email,
      warehouseId: doc.warehouseId,
      warehouseName: doc.warehouseName,
      salespersonId: doc.salespersonId,
      salespersonName: doc.salespersonName,
      shippingAddress: doc.shippingAddress,
      shippingCourier: doc.shippingCourier,
      shippingFee: 0,
      notes: doc.notes,
      terms: doc.terms,
      items: picked.map((p) => ({ ...p.item, qty: p.qty })),
    }, { sourceKind: kind, sourceId: doc.id, sourceDocNo: doc.docNo });

    await runBatch(
      [
        ...picked.map((p) => ({
          sql: `UPDATE "document_flow_items" SET "deliveredQty" = "deliveredQty" + ? WHERE "id" = ?`,
          values: [p.qty, p.item.id],
        })),
        auditStatement(companyId, user.userId, kind, id, "UPDATE",
          `${FLOW_CONFIG[targetKind].docLabel} ${delivery.docNo} dibuat dari ${cfg.docLabel} ${doc.docNo} oleh ${user.name}.`),
      ],
      "Pengiriman dibuat tetapi progres pesanan gagal disimpan.",
    );
    const fresh = await getFlowDoc(companyId, kind, id);
    return {
      doc: fresh ?? doc,
      created: {
        kind: targetKind, id: delivery.id, docNo: delivery.docNo,
        path: `${FLOW_CONFIG[targetKind].basePath}/${delivery.id}`,
      },
      message: `${FLOW_CONFIG[targetKind].docLabel} ${delivery.docNo} dibuat dari ${doc.docNo}.`,
    };
  }

  // --- Buat Tagihan (konversi) ---
  if (action === "buat-tagihan") {
    const isSales = cfg.module === "penjualan";
    // Pemesanan/Pesanan Pembelian: qty sebagian dari sisa belum
    // ditagih. Penawaran/Pengiriman: seluruh item dokumen.
    const partial = kind === "pemesanan" || kind === "pesanan-pembelian";
    const picked = doc.items
      .map((item) => ({
        item,
        qty: partial
          ? clampActionQty(quantities?.[item.id ?? ""], remainingQty(item.qty, item.invoicedQty))
          : item.qty,
      }))
      .filter((p) => p.qty > 0);
    if (picked.length === 0) {
      throw new FlowError("Semua item sudah ditagih penuh. Tidak ada sisa untuk tagihan baru.");
    }
    const today = jakartaToday();
    const due = doc.dueDate?.slice(0, 10) || today;
    const itemsPayload = picked.map((p) => ({
      productId: p.item.productId || undefined,
      description: p.item.description,
      qty: p.qty,
      unit: p.item.unit,
      ...(isSales
        ? { unitPrice: p.item.unitPrice, discount: p.item.discountPct }
        : { unitCost: p.item.unitPrice }),
      taxRate: p.item.taxRate,
    }));

    // DP pemesanan mengurangi tagihan hanya saat penagihan menutup
    // seluruh sisa qty, dan hanya sekali (dpApplied).
    let downPayment = 0;
    if (kind === "pemesanan" && doc.paidAmount > doc.dpApplied) {
      const coversAll = doc.items.every((item) => {
        const p = picked.find((x) => x.item.id === item.id);
        return item.invoicedQty + (p?.qty ?? 0) >= item.qty;
      });
      if (coversAll) downPayment = doc.paidAmount - doc.dpApplied;
    }

    const invoice = isSales
      ? await createSalesInvoiceDoc(companyId, user.userId, {
          contactId: doc.contactId,
          transDate: today,
          dueDate: due,
          notes: doc.notes || undefined,
          reference: doc.docNo,
          tag: doc.tag || undefined,
          warehouseId: doc.warehouseId || undefined,
          shippingFee: partial ? 0 : doc.shippingFee,
          downPayment,
          items: itemsPayload,
        })
      : await createPurchaseBillDoc(companyId, user.userId, {
          contactId: doc.contactId,
          transDate: today,
          dueDate: due,
          reference: doc.docNo,
          tag: doc.tag || undefined,
          shippingFee: partial ? 0 : doc.shippingFee,
          items: itemsPayload,
        });
    const invoiceNo = isSales
      ? (invoice as { invoiceNo: string }).invoiceNo
      : (invoice as { billNo: string }).billNo;

    const statements: Statement[] = [
      auditStatement(companyId, user.userId, kind, id, "UPDATE",
        `Tagihan ${invoiceNo} dibuat dari ${cfg.docLabel} ${doc.docNo} oleh ${user.name}.`),
    ];
    if (partial) {
      for (const p of picked) {
        statements.push({
          sql: `UPDATE "document_flow_items" SET "invoicedQty" = "invoicedQty" + ? WHERE "id" = ?`,
          values: [p.qty, p.item.id],
        });
      }
      if (downPayment > 0) {
        statements.push({
          sql: `UPDATE "document_flow" SET "dpApplied" = "dpApplied" + ?, "updatedAt" = ? WHERE "id" = ?`,
          values: [downPayment, now, id],
        });
      }
    } else {
      statements.push({
        sql: `UPDATE "document_flow" SET "convertedDocId" = ?, "convertedDocNo" = ?, "updatedAt" = ?
              WHERE "companyId" = ? AND "kind" = ? AND "id" = ?`,
        values: [invoice.id, invoiceNo, now, companyId, kind, id],
      });
      // Pengiriman dari pemesanan: tandai item pemesanan sumber
      // ikut tertagih supaya status pemesanan ikut bergerak.
      if ((kind === "pengiriman" || kind === "pengiriman-pembelian") && doc.sourceId) {
        const source = await getFlowDoc(
          companyId,
          kind === "pengiriman" ? "pemesanan" : "pesanan-pembelian",
          doc.sourceId,
        );
        if (source) {
          for (const p of picked) {
            const srcItem = source.items.find(
              (si) => si.description === p.item.description && si.productId === p.item.productId,
            );
            if (srcItem?.id) {
              const add = Math.min(p.qty, remainingQty(srcItem.qty, srcItem.invoicedQty));
              if (add > 0) {
                statements.push({
                  sql: `UPDATE "document_flow_items" SET "invoicedQty" = "invoicedQty" + ? WHERE "id" = ?`,
                  values: [add, srcItem.id],
                });
              }
            }
          }
        }
      }
    }
    await runBatch(statements, "Tagihan dibuat tetapi progres dokumen gagal disimpan.");

    const fresh = await getFlowDoc(companyId, kind, id);
    return {
      doc: fresh ?? doc,
      created: {
        kind: isSales ? "tagihan-penjualan" : "tagihan-pembelian",
        id: invoice.id,
        docNo: invoiceNo,
        path: isSales ? `/penjualan/${invoice.id}` : `/pembelian/${invoice.id}`,
      },
      message: `Tagihan ${invoiceNo} dibuat dari ${doc.docNo}. Jurnal dan stok tercatat di tagihan.`,
    };
  }

  throw new FlowError("Aksi tidak dikenal.");
}

// Opsi form bersama: kontak sesuai modul, produk, termin, pajak,
// gudang, salesperson (kontak karyawan), tag dokumen, nomor pratinjau.
export async function getFlowFormOptions(companyId: string, kind: FlowKind) {
  const cfg = FLOW_CONFIG[kind];
  const [seq, contacts, products, terms, taxes, warehouses, salespersons, tags] =
    await Promise.all([
      prisma.numberSequence.findUnique({
        where: { companyId_docType: { companyId, docType: cfg.seqType } },
      }),
      prisma.contact.findMany({
        where: { companyId, type: { contains: cfg.contactType } },
        select: { id: true, name: true, email: true },
        orderBy: { name: "asc" },
      }),
      cfg.module === "penjualan"
        ? prisma.product.findMany({
            where: { companyId, isSold: true },
            select: { id: true, sku: true, name: true, unit: true, sellPrice: true },
            orderBy: { name: "asc" },
          })
        : prisma.product.findMany({
            where: { companyId },
            select: { id: true, sku: true, name: true, unit: true, buyPrice: true },
            orderBy: { name: "asc" },
          }),
      prisma.paymentTerm.findMany({ where: { companyId }, orderBy: { days: "asc" } }),
      prisma.tax.findMany({ where: { companyId }, orderBy: { rate: "asc" } }),
      prisma.warehouse.findMany({
        where: { companyId },
        select: { id: true, code: true, name: true, isDefault: true },
        orderBy: [{ isDefault: "desc" }, { name: "asc" }],
      }),
      prisma.contact.findMany({
        where: { companyId, type: { contains: "employee" } },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      getFlowTags(companyId, kind),
    ]);
  return {
    initialNo: seq
      ? `${seq.prefix}${String(seq.nextNumber).padStart(seq.padding, "0")}`
      : `${cfg.defaultPrefix}0001`,
    contacts,
    products: products.map((p: {
      id: string; sku: string; name: string; unit: string;
      sellPrice?: unknown; buyPrice?: unknown;
    }) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      unit: p.unit,
      price: Number("sellPrice" in p ? p.sellPrice : p.buyPrice) || 0,
    })),
    terms: terms.map((t: { id: string; name: string; days: number }) => ({ id: t.id, name: t.name, days: t.days })),
    taxes: taxes.map((t: { id: string; name: string; rate: unknown }) => ({ id: t.id, name: t.name, rate: Number(t.rate) })),
    warehouses,
    salespersons,
    documentTags: tags,
  };
}

export async function getFlowTags(companyId: string, kind: FlowKind): Promise<string[]> {
  await ensureDocumentFlowTables();
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT DISTINCT "tag" AS tag FROM "document_flow"
     WHERE "companyId" = ? AND "kind" = ? AND "tag" IS NOT NULL AND "tag" != ''
     ORDER BY "tag" ASC LIMIT 50`,
    companyId,
    kind,
  )) as Array<{ tag: string }>;
  return rows.map((r) => r.tag);
}

// --- Attachment dokumen alur (R2 yang sama dengan pembayaran) ---

export async function storeFlowAttachment(
  companyId: string,
  kind: FlowKind,
  id: string,
  file: File,
): Promise<{ name: string }> {
  await ensureDocumentFlowTables();
  const doc = await getFlowRow(companyId, kind, id);
  if (!doc) throw new FlowError("Dokumen tidak ditemukan.", 404);
  const invalid = validateAttachment(file);
  if (invalid) throw new FlowError(invalid);
  const bucket = await getProductImagesBucket();
  if (!bucket) {
    throw new FlowError("Penyimpanan attachment belum tersambung (binding R2 PRODUCT_IMAGES).", 503);
  }
  const safeName = file.name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "attachment";
  const key = `${companyId}/document-attachments/${kind}/${crypto.randomUUID()}-${safeName}`;
  await bucket.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type, cacheControl: "private, max-age=300" },
  });
  await prisma.$executeRawUnsafe(
    `UPDATE "document_flow" SET "attachmentKey" = ?, "attachmentName" = ?, "updatedAt" = ?
     WHERE "companyId" = ? AND "kind" = ? AND "id" = ?`,
    key,
    file.name,
    new Date().toISOString(),
    companyId,
    kind,
    id,
  );
  return { name: file.name };
}

export async function getFlowAttachment(
  companyId: string,
  kind: FlowKind,
  id: string,
): Promise<{ key: string; name: string } | null> {
  await ensureDocumentFlowTables();
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT "attachmentKey", "attachmentName" FROM "document_flow"
     WHERE "companyId" = ? AND "kind" = ? AND "id" = ? LIMIT 1`,
    companyId,
    kind,
    id,
  )) as Array<{ attachmentKey: string | null; attachmentName: string | null }>;
  const row = rows[0];
  if (!row?.attachmentKey) return null;
  return { key: row.attachmentKey, name: row.attachmentName || "attachment" };
}

// Gear penomoran: ubah prefix + digit urutan dokumen berikutnya.
// Nomor yang sudah terbit tidak berubah; nextNumber tidak digeser.
export async function updateFlowNumbering(
  companyId: string,
  kind: FlowKind,
  prefix: string,
  padding: number,
): Promise<string> {
  const cfg = FLOW_CONFIG[kind];
  const cleanPrefix = prefix.trim().slice(0, 20);
  if (!cleanPrefix) throw new FlowError("Awalan nomor wajib diisi.");
  const cleanPadding = Math.min(10, Math.max(1, Math.round(padding) || 4));
  const seq = await prisma.numberSequence.upsert({
    where: { companyId_docType: { companyId, docType: cfg.seqType } },
    update: { prefix: cleanPrefix, padding: cleanPadding },
    create: {
      companyId,
      docType: cfg.seqType,
      prefix: cleanPrefix,
      nextNumber: 1,
      padding: cleanPadding,
    },
  });
  return `${seq.prefix}${String(seq.nextNumber).padStart(seq.padding, "0")}`;
}
