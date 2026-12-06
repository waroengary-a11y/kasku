# Deploy GET /api/inventory (untuk layar Inventori APK)

## Yang dibuat (2026-12-03 01:00 WIB)

- Endpoint baru `src/app/api/inventory/route.ts` — GET, baca saja, tanpa migrasi D1.
  - Auth cookie session seperti endpoint lain (401 kalau belum login).
  - Hanya bahan baku: `isPurchased = true`, dan BUKAN menu yang punya resep.
  - `qtyOnHand` dibaca langsung dari `WarehouseStock` gudang utama
    (`isDefault = true`, fallback gudang pertama) — bukan dihitung dari faktur.
  - `unit` = `stockUnit` dari konversi satuan (channel-settings), fallback `product.unit`.
  - `minStock` dari `minStocks` di channel-settings (yang diedit owner dari APK).
  - Response: `{ warehouse: {id, name, isDefault} | null, items: [{productId, name, sku, unit, qtyOnHand, avgCost, minStock}] }`.
- Tidak ada migrasi D1 baru (tabel Warehouse / WarehouseStock sudah ada).
- Tidak ada halaman web baru — web tetap tanpa halaman stok.

## Deploy (Terminal Mac, di ~/Downloads/KASKU)

```bash
cd ~/Downloads/KASKU
npm run cf:deploy
```

## Verifikasi

1. Setelah deploy, buka di browser (sudah login KASKU):
   `https://kasku.waroengary.workers.dev/api/inventory`
   Harus mengembalikan JSON `{ warehouse, items }` (bukan 404/500).
2. Buka APK → Inventori → tarik ke bawah (pull-to-refresh).
   Kartu "Sisa stok belum tersedia" harus hilang dan tiap bahan baku
   menampilkan sisa stok + status menipis (`qtyOnHand <= minStock`) /
   habis (`qtyOnHand <= 0`).
3. Kalau endpoint belum live (404), APK tetap menampilkan daftar bahan
   baku tanpa angka sisa — itu perilaku yang benar, bukan bug.

## Catatan

- Deploy ini juga mengaktifkan endpoint lain yang sudah menunggu deploy:
  GET /api/dashboard (Beranda owner APK) + perbaikan 500 channel-settings
  + perbaikan kontak "Pelanggan Umum" di checkout Dine In.
- Sebelum deploy, kalau masih mau menangkap penyebab 500 channel-settings
  lewat `wrangler tail`, lakukan dulu — deploy akan menutupi errornya.
