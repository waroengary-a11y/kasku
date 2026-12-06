import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { PrismaClient } from "@/generated/prisma/client";

const globalForPrisma = globalThis as unknown as {
  localPrisma: PrismaClient | undefined;
};

function ensureSqliteInitialized(
  DatabaseCtor: new (filename: string) => {
    prepare: (sql: string) => { get: () => unknown; all: () => unknown[] };
    exec: (sql: string) => void;
    close: () => void;
  },
  dbFilePath: string
) {
  fs.mkdirSync(path.dirname(dbFilePath), { recursive: true });
  const db = new DatabaseCtor(dbFilePath);
  try {
    const existing = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='User'")
      .get();
    if (!existing) {
      const sqlPath = path.resolve(/*turbopackIgnore: true*/ process.cwd(), "prisma/init.sql");
      if (fs.existsSync(sqlPath)) {
        const sql = fs.readFileSync(sqlPath, "utf8");
        db.exec(sql);
      }
    }
    // Pengaturan channel disimpan di Company.planTier (JSON prefix ch_v2:):
    // tambah kolom kalau dev.db lama belum punya, supaya
    // GET /api/channel-settings tidak 500 di lokal.
    const companyColumns = db.prepare('PRAGMA table_info("Company")').all() as Array<{ name: string }>;
    if (companyColumns.length && !companyColumns.some((column) => column.name === "planTier")) {
      db.exec('ALTER TABLE "Company" ADD COLUMN "planTier" TEXT NOT NULL DEFAULT \'starter\'');
    }
    const productColumns = db.prepare('PRAGMA table_info("Product")').all() as Array<{ name: string }>;
    if (productColumns.length && !productColumns.some((column) => column.name === "imageKey")) {
      db.exec('ALTER TABLE "Product" ADD COLUMN "imageKey" TEXT');
    }
    // Idempotency key transaksi offline APK: tambah kolom kalau dev.db lama
    // belum punya (pola yang sama seperti imageKey di atas).
    const posColumns = db.prepare('PRAGMA table_info("PosTransaction")').all() as Array<{ name: string }>;
    if (posColumns.length && !posColumns.some((column) => column.name === "clientMutationId")) {
      db.exec('ALTER TABLE "PosTransaction" ADD COLUMN "clientMutationId" TEXT');
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS "PosTransaction_companyId_clientMutationId_key" ON "PosTransaction"("companyId", "clientMutationId") WHERE "clientMutationId" IS NOT NULL');
    }
    // Pencatat pembuat faktur pembelian (filter "punya saya" di APK):
    // tambah kolom kalau dev.db lama belum punya.
    const purchaseColumns = db.prepare('PRAGMA table_info("PurchaseInvoice")').all() as Array<{ name: string }>;
    if (purchaseColumns.length && !purchaseColumns.some((column) => column.name === "createdById")) {
      db.exec('ALTER TABLE "PurchaseInvoice" ADD COLUMN "createdById" TEXT');
      db.exec('CREATE INDEX IF NOT EXISTS "PurchaseInvoice_companyId_createdById_idx" ON "PurchaseInvoice"("companyId", "createdById")');
    }
    // Pencatat pembuat biaya (filter "punya saya" di APK): sama seperti pembelian.
    const expenseColumns = db.prepare('PRAGMA table_info("Expense")').all() as Array<{ name: string }>;
    if (expenseColumns.length && !expenseColumns.some((column) => column.name === "createdById")) {
      db.exec('ALTER TABLE "Expense" ADD COLUMN "createdById" TEXT');
      db.exec('CREATE INDEX IF NOT EXISTS "Expense_companyId_createdById_idx" ON "Expense"("companyId", "createdById")');
    }
    // Pencatat pembuat faktur penjualan (filter "punya saya" di APK): sama seperti pembelian/biaya.
    const salesColumns = db.prepare('PRAGMA table_info("SalesInvoice")').all() as Array<{ name: string }>;
    if (salesColumns.length && !salesColumns.some((column) => column.name === "createdById")) {
      db.exec('ALTER TABLE "SalesInvoice" ADD COLUMN "createdById" TEXT');
      db.exec('CREATE INDEX IF NOT EXISTS "SalesInvoice_companyId_createdById_idx" ON "SalesInvoice"("companyId", "createdById")');
    }
    // Versi sesi untuk logout semua perangkat (lihat src/lib/auth.ts):
    // tambah kolom kalau dev.db lama belum punya.
    const userColumns = db.prepare('PRAGMA table_info("User")').all() as Array<{ name: string }>;
    if (userColumns.length && !userColumns.some((column) => column.name === "sessionVersion")) {
      db.exec('ALTER TABLE "User" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0');
    }
  } finally {
    db.close();
  }
}

export function getLocalPrismaClient(): PrismaClient {
  if (!globalForPrisma.localPrisma) {
    const dbUrl = process.env.DATABASE_URL ?? "file:./dev.db";
    const sqlitePath = dbUrl.startsWith("file:")
      ? path.resolve(/*turbopackIgnore: true*/ process.cwd(), dbUrl.replace(/^file:/, ""))
      : dbUrl;

    const req = createRequire(path.resolve(/*turbopackIgnore: true*/ process.cwd(), "package.json"));
    const Database = req("better-sqlite3");
    const { PrismaBetterSqlite3 } = req("@prisma/adapter-better-sqlite3");

    ensureSqliteInitialized(Database, sqlitePath);
    const adapter = new PrismaBetterSqlite3({ url: `file:${sqlitePath}` });
    globalForPrisma.localPrisma = new PrismaClient({ adapter });
  }
  return globalForPrisma.localPrisma;
}
