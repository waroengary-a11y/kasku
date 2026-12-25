// Tabel runtime riwayat opname + re-export logika murni.
import { prisma } from "@/lib/prisma";
export * from "@/lib/stock-opname-core";

let tablesReady: Promise<void> | null = null;
export function ensureOpnameTables(): Promise<void> {
  if (!tablesReady) {
    tablesReady = (async () => {
      await prisma.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "stock_opnames" (
          "id" TEXT PRIMARY KEY,
          "companyId" TEXT NOT NULL,
          "warehouseId" TEXT NOT NULL,
          "docNo" TEXT NOT NULL,
          "createdById" TEXT,
          "createdByName" TEXT,
          "totalDiffValue" REAL NOT NULL DEFAULT 0,
          "lineCount" INTEGER NOT NULL DEFAULT 0,
          "journalEntryId" TEXT,
          "createdAt" TEXT NOT NULL
        )`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "stock_opname_items" (
          "id" TEXT PRIMARY KEY,
          "opnameId" TEXT NOT NULL,
          "productId" TEXT NOT NULL,
          "productName" TEXT NOT NULL,
          "unit" TEXT NOT NULL,
          "systemQty" REAL NOT NULL,
          "realQty" REAL NOT NULL,
          "diffQty" REAL NOT NULL,
          "unitCost" REAL NOT NULL,
          "diffValue" REAL NOT NULL,
          "reason" TEXT NOT NULL,
          "note" TEXT NOT NULL DEFAULT ''
        )`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "stock_opnames_company_created" ON "stock_opnames" ("companyId", "createdAt")`,
      );
    })().catch((err) => {
      tablesReady = null;
      throw err;
    });
  }
  return tablesReady;
}
