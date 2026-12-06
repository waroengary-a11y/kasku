# Tugas: Aktifkan Mode Offline KASKU di server (deploy)

> Instruksi ini untuk AI lain yang punya akses Terminal di Mac ini.
> Muse (yang menulis file ini) tidak bisa menjalankan Terminal, jadi
> tolong jalankan langkah-langkah di bawah dan laporkan hasilnya.

## Konteks

- Proyek: Next.js 16 + Prisma 7 + Cloudflare (OpenNext, D1 `kasku-db`),
  di `/Users/apple/Downloads/KASKU`. Worker: `https://kasku.waroengary.workers.dev`.
- Kode server untuk mode offline SUDAH diubah (jangan diubah lagi kecuali
  ada error yang mengharuskannya):
  - `prisma/schema.prisma` — `PosTransaction.clientMutationId String?` +
    `@@unique([companyId, clientMutationId])`
  - `prisma/migrations/202612020001_add_pos_client_mutation_id/migration.sql` (baru)
  - `prisma/init.sql` — kolom + index yang sama (untuk init baru)
  - `src/lib/prisma-local.ts` — auto-migrasi kolom untuk dev.db lokal
  - `src/app/api/pos/checkout/route.ts` — dedupe idempotency + simpan
    `clientMutationId` (jalur Prisma dan jalur D1)
  - `src/lib/pos-checkout-d1.ts` — INSERT `PosTransaction` simpan
    `clientMutationId`
- APK (Expo) sudah jadi dan ada di `/Users/apple/Downloads/kasku-mobile.zip`
  (mode offline: antrean SQLite, sync otomatis, checkout offline Tunai saja).
- `npx next build` + TypeScript SUDAH lolos. Yang gagal selama ini hanya
  langkah `npx opennextjs-cloudflare build` di dalam `npm run cf:deploy`.
- Penyebab terakhir yang sudah diperbaiki: `node_modules/miniflare` rusak
  (file `dist/src/index.js` hilang). Sudah diperbaiki dengan
  `rm -rf node_modules/miniflare && npm install` — file itu sekarang ada.

## Yang harus dilakukan (urut)

```sh
cd ~/Downloads/KASKU

# 1. Terapkan migrasi ke D1 remote (SKIP langkah ini kalau sudah sukses
#    dijalankan sebelumnya — menjalankannya 2x akan error "duplicate
#    column", itu tandanya sudah teraplikasi, lanjut saja).
npx wrangler d1 execute kasku-db --remote --file=./prisma/migrations/202612020001_add_pos_client_mutation_id/migration.sql

# 2. Deploy ke Cloudflare
npm run cf:deploy
```

## Jangan lakukan ini

- JANGAN jalankan `npx prisma migrate deploy` — proyek ini tidak memakai
  riwayat migrasi Prisma (DB dibangun dari `prisma/init.sql`), jadi perintah
  itu selalu error P3005.
- JANGAN jalankan `wrangler` tanpa `npx` — binary wrangler tidak ada di PATH,
  pakai `npx wrangler`.
- Warning `EBADENGINE` soal Node v25.2.1 boleh diabaikan.

## Kalau gagal lagi

- Kalau `opennextjs-cloudflare build` gagal soal modul hilang lagi, hapus
  folder paket yang dimaksud di `node_modules`, jalankan `npm install`, lalu
  ulangi `npm run cf:deploy`.
- Kalau `npm install` gagal karena disk penuh (ENOSPC), bersihkan dulu:
  `rm -rf node_modules`, `npm cache clean --force`, kosongkan Trash, lalu
  `npm install` lagi.
- Kalau error lain, simpan SELURUH output terminal (termasuk baris-baris
  SEBELUM tulisan "Command failed") dan laporkan ke user.

## Kriteria selesai

- Perintah migrasi D1 sukses (atau sudah teraplikasi sebelumnya).
- `npm run cf:deploy` selesai tanpa error dan worker baru tayang.
- Verifikasi: `curl -s https://kasku.waroengary.workers.dev/api/auth/session`
  harus mengembalikan `401 {"user":null}` (artinya worker hidup).
- Laporkan ke user: sukses/gagal + output error lengkap kalau gagal.
