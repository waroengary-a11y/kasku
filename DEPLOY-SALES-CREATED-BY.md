# Deploy: Penjualan hanya menampilkan punya sendiri (APK)

## Yang berubah
- `prisma/schema.prisma`: `SalesInvoice.createdById String?` + index
  `@@index([companyId, createdById])` (tanpa relasi ke User, sama seperti
  `PurchaseInvoice`/`Expense`).
- `prisma/init.sql`: kolom yang sama untuk DB lokal baru (tanpa baris index,
  sama seperti Pembelian/Biaya di file itu).
- `prisma/migrations/202612040001_add_sales_created_by/migration.sql`: migrasi D1.
- `src/lib/prisma-local.ts`: dev.db lama otomatis ditambah kolomnya.
- `src/app/api/sales/invoices/route.ts`:
  - POST mencatat `createdById: session.userId` saat faktur dibuat.
  - GET `?mine=true`: kasir hanya melihat faktur yang ia buat; owner tetap melihat semua.
- `src/app/api/pos/checkout/route.ts` + `src/lib/pos-checkout-d1.ts`:
  checkout POS mencatat `createdById` dari kasir/owner yang checkout, di
  kedua jalur (D1 batch dan Prisma lokal). Owner checkout tanpa shift tetap
  tercatat sebagai pembuatnya (`cashierId` = `session.userId`).
  Pengecualian: rekap channel online yang sudah ada hari itu hanya di-UPDATE
  (tambah nominal), jadi `createdById`-nya tetap milik pembuat rekap pertama
  hari itu.
- `src/app/api/sales/invoices/[id]/route.ts` (GET/PATCH/DELETE) dan
  `[id]/payment/route.ts` (POST): kasir yang memanggil faktur milik kasir
  lain ditolak 403. Pembelian/Biaya TIDAK punya guard seperti ini.

## Perintah (URUTAN PENTING — migrasi D1 dulu, baru deploy)

```bash
cd ~/Downloads/KASKU
npx wrangler d1 execute kasku-db --remote --file=prisma/migrations/202612040001_add_sales_created_by/migration.sql
npm run cf:deploy
```

JANGAN jalankan `prisma migrate deploy` (proyek ini tidak memakai riwayat migrate; akan gagal P3005).

## Kalau deploy dulu sebelum migrasi D1
Buat faktur penjualan / checkout POS akan gagal (kolom `createdById` belum ada di D1).
Perbaiki dengan menjalankan perintah migrasi di atas, lalu deploy ulang.

## Catatan
- Faktur lama (dibuat sebelum perubahan ini) punya `createdById` NULL,
  jadi tidak muncul di daftar kasir saat filter aktif. Owner tetap melihat semua.
- Guard 403 di route [id]/payment hanya berlaku bila `createdById` terisi
  dan berbeda: faktur lama (NULL) pemiliknya tidak tercatat, jadi tetap bisa
  dibuka/dibayar kasir mana pun lewat id langsung. Kalau mau ketat, ubah guard
  jadi menolak juga saat `createdById` NULL — konsekuensinya kasir tidak bisa
  lagi membuka faktur lama sama sekali.
- Sampai deploy selesai, APK baru tetap jalan: server lama mengabaikan
  `?mine=true` (daftar masih menampilkan semua), dan buat faktur/checkout tetap
  berhasil karena kode lama belum memakai kolom baru.
- Cek cepat setelah deploy: login sebagai kasir di APK, checkout satu transaksi,
  lalu lihat riwayat Penjualan — hanya faktur kasir itu yang muncul; login owner
  tetap melihat semua.
