-- Versi sesi untuk logout semua perangkat (dipakai POST /api/auth/logout-all).
-- Tiap logout-all menaikkan angka ini; token JWT dengan versi lama langsung
-- tidak berlaku (dicek di src/lib/auth.ts getSession). Nilai awal 0 untuk
-- semua akun yang sudah ada, dan token lama yang belum membawa versi dianggap 0.
ALTER TABLE "User" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;
