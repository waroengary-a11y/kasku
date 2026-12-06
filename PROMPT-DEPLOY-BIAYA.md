# Prompt deploy Biaya — copy-paste ke AI lain

Tolong deploy perubahan server untuk menu Biaya di proyek KASKU.

Proyek: ~/Downloads/KASKU (Next.js + Prisma + Cloudflare Workers/D1).

Perubahan kode SUDAH ada di file, jangan ubah apa-apa:
- Expense.createdById di prisma/schema.prisma dan prisma/init.sql
- Migrasi: prisma/migrations/202612020003_add_expense_created_by/migration.sql
- GET /api/expenses?mine=true dan POST /api/expenses mencatat createdById
  (src/app/api/expenses/route.ts)

Yang harus kamu lakukan, URUTAN WAJIB:

1. Jalankan migrasi D1 DULU:
   cd ~/Downloads/KASKU
   npx wrangler d1 execute kasku-db --remote --file=prisma/migrations/202612020003_add_expense_created_by/migration.sql

2. Baru deploy:
   npm run cf:deploy

JANGAN jalankan `prisma migrate deploy` — proyek ini tidak pakai riwayat migrasi Prisma (akan error P3005). D1 diurus lewat wrangler d1 execute seperti di atas.

Kalau `wrangler: command not found`, pakai `npx wrangler`. Kalau cf:deploy gagal karena miniflare rusak, hapus folder node_modules/miniflare lalu npm install dan ulangi deploy.

Setelah selesai, verifikasi:
- Deploy sukses tanpa error.
- Cek kolomnya ada: npx wrangler d1 execute kasku-db --remote --command="PRAGMA table_info(\"Expense\");" — pastikan ada createdById.
- Laporkan hasilnya ke saya.
