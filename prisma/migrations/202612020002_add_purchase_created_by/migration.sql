-- Tambah pencatat pembuat faktur pembelian (filter "punya saya" di APK).
-- Faktur lama (dibuat sebelum kolom ini ada) bernilai NULL dan tidak
-- muncul di daftar kasir saat filter aktif; owner tetap melihat semua.
ALTER TABLE "PurchaseInvoice" ADD COLUMN "createdById" TEXT;
CREATE INDEX IF NOT EXISTS "PurchaseInvoice_companyId_createdById_idx" ON "PurchaseInvoice"("companyId", "createdById");
