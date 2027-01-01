import { prisma } from "@/lib/prisma";

// Index pendukung query panas yang belum ada di skema, dibuat runtime
// pola yang sama seperti ensureSelfOrderTable/push_tokens
// (CREATE INDEX IF NOT EXISTS, sekali per isolate). Tanpa index ini
// D1 memindai seluruh tabel untuk:
// - StockMovement PURCHASE terbaru per gudang+produk (inventori;
//   covering: id+unitCost ikut supaya window scan tanpa lookup tabel),
// - daftar SalesQuote/PurchaseOrder per company urut transDate,
// - StockMovement per sumber (sourceType+sourceId: hapus/cek mutasi
//   milik satu dokumen sumber),
// - JournalEntry per company urut transDate (daftar jurnal, delta
//   snapshot saldo di accounting.ts; createdAt ikut covering),
// - JournalEntry per company+status rentang createdAt (ringkasan
//   shift pos-shift.ts: semantiknya createdAt, BUKAN transDate —
//   jurnal backdate yang dibuat saat shift tetap harus terhitung,
//   jadi index ini yang membuat filter createdAt jadi range scan),
// - self_orders per company+tanggal+status urut createdAt (antrean
//   pesanan masuk hari ini),
// - SalesInvoice per company+kontak+status (piutang per kontak),
// - CompanyUser per userId (login: company milik user; unique
//   companyId+userId tidak membantu lookup dari sisi userId).
const INDEX_SQL = [
  `CREATE INDEX IF NOT EXISTS "AuditLog_pos_void_idx" ON "AuditLog"("companyId","auditableType","action","auditableId")`,
  `CREATE INDEX IF NOT EXISTS "StockMovement_sourceType_warehouseId_productId_movementDate_idx" ON "StockMovement"("sourceType", "warehouseId", "productId", "movementDate", "id", "unitCost")`,
  `CREATE INDEX IF NOT EXISTS "SalesQuote_companyId_transDate_idx" ON "SalesQuote"("companyId", "transDate")`,
  `CREATE INDEX IF NOT EXISTS "PurchaseOrder_companyId_transDate_idx" ON "PurchaseOrder"("companyId", "transDate")`,
  `CREATE INDEX IF NOT EXISTS "StockMovement_sourceType_sourceId_idx" ON "StockMovement"("sourceType", "sourceId")`,
  `CREATE INDEX IF NOT EXISTS "JournalEntry_companyId_transDate_createdAt_idx" ON "JournalEntry"("companyId", "transDate", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "JournalEntry_companyId_status_createdAt_idx" ON "JournalEntry"("companyId", "status", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "self_orders_companyId_orderDate_status_createdAt_idx" ON "self_orders"("companyId", "orderDate", "status", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "SalesInvoice_companyId_contactId_status_idx" ON "SalesInvoice"("companyId", "contactId", "status")`,
  `CREATE INDEX IF NOT EXISTS "CompanyUser_userId_idx" ON "CompanyUser"("userId")`,
];

// Jangan berbagi promise I/O antar-request Worker. Pada isolate baru,
// satu pemeriksaan skema cukup jika semua indeks sudah ada.
let nextCheck = 0;
export async function ensureD1Indexes(): Promise<void> {
  if (Date.now() < nextCheck) return;
  nextCheck = Date.now() + 60_000;
  try {
    const objects = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT name FROM sqlite_master WHERE type IN ('index', 'table')
    `;
    const names = new Set(objects.map((obj) => obj.name));
    let complete = true;
    for (const sql of INDEX_SQL) {
      const match = sql.match(/EXISTS "([^"]+)" ON "([^"]+)"/);
      if (!match || names.has(match[1])) continue;
      if (!names.has(match[2])) { complete = false; continue; }
      try { await prisma.$executeRawUnsafe(sql); }
      catch { complete = false; }
    }
    if (complete) nextCheck = Infinity;
  } catch {
    // Indeks hanya optimasi. Kegagalan metadata tidak memblokir kasir.
  }
}
