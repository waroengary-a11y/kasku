# Deploy: Pembelian hanya menampilkan punya sendiri (APK)

## Yang berubah
- `prisma/schema.prisma`: `PurchaseInvoice.createdById String?` + index.
- `prisma/init.sql`: kolom yang sama untuk DB lokal baru.
- `prisma/migrations/202612020002_add_purchase_created_by/migration.sql`: migrasi D1.
- `src/lib/prisma-local.ts`: dev.db lama otomatis ditambah kolomnya.
- `src/app/api/purchases/invoices/route.ts`:
  - POST mencatat `createdById: session.userId` saat faktur dibuat.
  - GET `?mine=true`: kasir hanya melihat faktur yang ia buat; owner tetap melihat semua.
- APK: `getPurchaseInvoices()` memanggil `?mine=true`.

## Perintah (URUTAN PENTING — migrasi D1 dulu, baru deploy)

```bash
cd ~/Downloads/KASKU
npx wrangler d1 execute kasku-db --remote --file=prisma/migrations/202612020002_add_purchase_created_by/migration.sql
npm run cf:deploy
```

JANGAN jalankan `prisma migrate deploy` (proyek ini tidak memakai riwayat migrate; akan gagal P3005).

## Kalau deploy dulu sebelum migrasi D1
Buat faktur pembelian akan gagal (kolom `createdById` belum ada di D1).
Perbaiki dengan menjalankan perintah migrasi di atas, lalu deploy ulang.

## Catatan
- Faktur lama (dibuat sebelum perubahan ini) punya `createdById` NULL,
  jadi tidak muncul di daftar kasir saat filter aktif. Owner tetap melihat semua.
- Sampai deploy selesai, APK baru tetap jalan: server lama mengabaikan
  `?mine=true` (daftar masih menampilkan semua), dan buat faktur tetap
  berhasil karena kode lama belum memakai kolom baru.
- Cek cepat setelah deploy: login sebagai kasir di APK, buat satu pembelian,
  lalu lihat riwayat — hanya pembelian kasir itu yang muncul.
