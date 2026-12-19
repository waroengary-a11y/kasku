-- Self Order (pickup) KASKU — CATATAN skema, jangan dijalankan manual
-- tanpa menyelaraskan dengan runtime.
--
-- Tabel ini dibuat otomatis saat runtime oleh ensureSelfOrderTable()
-- di src/lib/self-order.ts (CREATE TABLE IF NOT EXISTS), supaya fitur
-- jalan di D1 live tanpa migrasi manual. Isi file ini harus sama
-- persis dengan SELF_ORDERS_CREATE_TABLE_SQL + index di file itu.
-- Tidak ada kolom nomor meja: self order ini pickup.
-- Nama + nomor telepon pelanggan wajib di level API (kolom nullable
-- di DB supaya baris lama/parsial tidak menggagalkan pembuatan tabel).
-- Status kontrak: MENUNGGU_KONFIRMASI -> DITERIMA -> SIAP -> SELESAI,
-- atau MENUNGGU_KONFIRMASI -> DITOLAK (rejectReason opsional).
-- waLog: JSON status kirim WhatsApp per tahap
-- (diterima/ditolak/siap/lunasDiserahkan: {status,error,at});
-- waStatus/waError cermin legacy tahap lunasDiserahkan.
-- customerNote: catatan global pelanggan untuk resto (opsional,
-- maks 300 karakter di level API; NULL = tanpa catatan).
-- trackingToken: token acak link tracking publik /tracking/[token]
-- (unik; baris lama di-backfill saat runtime).
-- Tabel fonnte_settings (token + template per tahap) juga runtime
-- di src/lib/fonnte.ts, kolom templateDiterima/templateDitolak/
-- templateSiap/templateLunasDiserahkan ditambah aman saat runtime.

CREATE TABLE IF NOT EXISTS "self_orders" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "companyId" TEXT NOT NULL,
    "queueNo" INTEGER NOT NULL,
    "orderDate" TEXT NOT NULL,
    "customerName" TEXT,
    "customerPhone" TEXT,
    "customerNote" TEXT,
    "itemsJson" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "invoiceId" TEXT,
    "rejectReason" TEXT,
    "waLog" TEXT,
    "waStatus" TEXT,
    "waError" TEXT,
    "trackingToken" TEXT,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS "self_orders_companyId_status_createdAt_idx" ON "self_orders"("companyId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "self_orders_companyId_orderDate_queueNo_idx" ON "self_orders"("companyId", "orderDate", "queueNo");
CREATE UNIQUE INDEX IF NOT EXISTS "self_orders_trackingToken_idx" ON "self_orders"("trackingToken");
