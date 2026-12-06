# Deploy — Pencatat pembuat biaya (menu Biaya APK)

Perubahan web (sudah diterapkan di file, 2026-12-02):
- `Expense.createdById` di `prisma/schema.prisma` + `prisma/init.sql`
  (+ `prisma-local.ts` untuk dev.db lokal).
- `GET /api/expenses?mine=true`: kasir hanya melihat biayanya sendiri;
  owner tetap melihat semua.
- `POST /api/expenses` mencatat `createdById: session.userId`.
- Migrasi: `prisma/migrations/202612020003_add_expense_created_by/migration.sql`

## Urutan wajib (jangan dibalik)

Jalankan dari `~/Downloads/KASKU`:

```bash
cd ~/Downloads/KASKU
npx wrangler d1 execute kasku-db --remote --file=prisma/migrations/202612020003_add_expense_created_by/migration.sql
npm run cf:deploy
```

1. **Migrasi D1 dulu.** Kalau deploy dulu, buat biaya dari APK gagal karena
   kolom `createdById` belum ada di D1.
2. **Baru `npm run cf:deploy`** (build + deploy worker dengan kode baru).

Jangan jalankan `prisma migrate deploy` — proyek ini tidak pakai riwayat
migrasi Prisma (P3005), D1 diurus lewat `wrangler d1 execute` seperti di atas.

## Catatan

- Biaya lama (`createdById` NULL) tidak muncul di daftar kasir; owner tetap
  melihat semua.
- Sampai deploy, APK baru tetap jalan: server lama mengabaikan `?mine=true`
  (kasir melihat semua biaya sampai filter aktif).
