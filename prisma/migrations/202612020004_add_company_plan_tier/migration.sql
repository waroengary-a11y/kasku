-- Kolom planTier menyimpan pengaturan channel (JSON dengan prefix ch_v2:)
-- di Company.planTier. Tanpa kolom ini, GET /api/channel-settings (dan
-- halaman Kasir web yang memanggil getChannelSettings saat render)
-- 500 karena query SELECT planTier gagal ("no such column").
-- Hanya untuk D1 remote; init.sql sudah punya kolom ini (DB baru aman),
-- dan prisma-local.ts sudah menambahkannya otomatis untuk dev.db lama.
ALTER TABLE "Company" ADD COLUMN "planTier" TEXT NOT NULL DEFAULT 'starter';
