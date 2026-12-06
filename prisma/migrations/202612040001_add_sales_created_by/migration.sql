-- Catat pembuat faktur penjualan (dipakai filter ?mine=true di APK, menu Penjualan).
-- Faktur lama (dibuat sebelum kolom ini ada) bernilai NULL dan tidak
-- muncul di daftar kasir saat filter aktif; owner tetap melihat semua.
ALTER TABLE "SalesInvoice" ADD COLUMN "createdById" TEXT;
CREATE INDEX IF NOT EXISTS "SalesInvoice_companyId_createdById_idx" ON "SalesInvoice"("companyId", "createdById");
