import { prisma } from "@/lib/prisma";

// Index pendukung query panas yang belum ada di skema, dibuat runtime
// pola yang sama seperti ensureSelfOrderTable/push_tokens
// (CREATE INDEX IF NOT EXISTS, sekali per isolate). Tanpa index ini
// D1 memindai seluruh tabel untuk:
// - StockMovement PURCHASE terbaru per gudang+produk (inventori;
//   covering: id+unitCost ikut supaya window scan tanpa lookup tabel),
// - daftar SalesQuote/PurchaseOrder per company urut transDate.
const INDEX_SQL = [
  `CREATE INDEX IF NOT EXISTS "StockMovement_sourceType_warehouseId_productId_movementDate_idx" ON "StockMovement"("sourceType", "warehouseId", "productId", "movementDate", "id", "unitCost")`,
  `CREATE INDEX IF NOT EXISTS "SalesQuote_companyId_transDate_idx" ON "SalesQuote"("companyId", "transDate")`,
  `CREATE INDEX IF NOT EXISTS "PurchaseOrder_companyId_transDate_idx" ON "PurchaseOrder"("companyId", "transDate")`,
];

let ensurePromise: Promise<void> | null = null;

export function ensureD1Indexes(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      for (const sql of INDEX_SQL) {
        // Tabel bisa belum ada di database lama: lewati index itu saja,
        // jangan gagalkan request pemanggil.
        await prisma.$executeRawUnsafe(sql).catch(() => undefined);
      }
    })().catch((err) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}
