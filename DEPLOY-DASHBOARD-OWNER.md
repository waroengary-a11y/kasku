# Deploy — Endpoint Dashboard Owner (Beranda owner APK)

## Yang berubah
- File BARU: `src/app/api/dashboard/route.ts` — `GET /api/dashboard`, khusus owner.
  Mengembalikan 4 widget tampilan mobile web: `cashWidgets` (saldo + grafik
  6 bulan per akun kas/bank), `apAging` (tagihan yang perlu dibayar),
  `expenseBreakdown` (biaya bulan ini), `profitLossMonthly` (laba rugi).
  Perhitungannya meniru persis cabang mobile di `src/app/page.tsx`.
- TIDAK ada perubahan schema / migrasi D1. TIDAK ada file lain yang diubah.

## Perintah (jalankan di Terminal Mac)

```
cd ~/Downloads/KASKU
npm run cf:deploy
```

Itu saja. Tidak perlu `prisma migrate deploy` (tidak ada migrasi) dan
tidak perlu `wrangler d1 execute`.

## Verifikasi
- Buka `https://kasku.waroengary.workers.dev/api/dashboard` tanpa login →
  harus 401 `{"error":"Sesi tidak valid."}` (route hidup).
- Login sebagai owner di web, lalu buka URL yang sama → JSON berisi
  `cashWidgets`, `apAging`, `expenseBreakdown`, `profitLossMonthly`.
- Login sebagai kasir (bukan owner) → 403
  `{"error":"Hanya owner yang bisa melihat dashboard."}`.

## Catatan
- Sampai deploy ini jalan, Beranda owner di APK akan menampilkan pesan
  galat (endpoint belum ada = 404). Beranda kasir tidak terpengaruh.
- Setelah deploy, tidak perlu build ulang APK — APK memanggil endpoint
  yang sama dan langsung menampilkan datanya.
