# Perbaiki 500 "Harga channel" di Kasir APK

## Gejala
Tarik ke bawah (pull-to-refresh) di menu Kasir APK → banner
`Gagal memuat: Harga channel (Request gagal (500)).`
Bukan cuma saat ditarik: setiap pemuatan Kasir yang mengambil
`GET /api/channel-settings` gagal dengan 500 yang sama.

## Status diagnosis (2026-12-02 23:03 WIB)
- `PRAGMA table_info(Company)` di D1 remote: kolom `planTier` ADA
  (cid 10, TEXT NOT NULL DEFAULT 'starter'). Migrasi 202612020004
  JANGAN dijalankan (akan gagal "duplicate column name").
- Isi `planTier` NORMAL untuk kedua perusahaan:
  - Ayam Geprek ARY: 3363 karakter, `ch_v2:{"channels":[{"channelId":"offline","commissionPct":0, ...`
  - Contoh: 1711 karakter, awal yang sama.
  Jadi bukan kolom hilang, bukan nilai korup/null, bukan data raksasa.
- Kode `getChannelSettings()` juga tidak bisa 500 dari isi JSON:
  `JSON.parse` sudah di-try/catch (JSON rusak → default, bukan 500).
- Sisa kemungkinan: query gagal di runtime (driver D1 / binding),
  worker yang di-deploy bukan kode yang sekarang, atau error di
  lapisan worker. Penyebab pasti hanya kelihatan di log worker.

## Perbaikan yang sudah dibuat di kode (Mac)
1. `src/lib/channel-settings-server.ts` — `getChannelSettings()` sekarang
   try/catch di sekeliling query: kalau query gagal, kembalikan
   pengaturan default, bukan 500.
2. `src/lib/prisma-local.ts` — dev.db lama otomatis ditambah kolom
   `planTier` (tidak wajib, tapi aman).

## Langkah 1 — Tangkap error aslinya (Terminal Mac, di ~/Downloads/KASKU)
```bash
cd ~/Downloads/KASKU
npx wrangler tail kasku
```
Tunggu sampai muncul "Connected" / "Listening", lalu di HP buka
Kasir dan tarik ke bawah untuk memicu 500-nya. Terminal akan
menampilkan error aslinya (baris "Error ..." beserta stack trace).
Salin/kirim baris error itu. Tekan `Ctrl+C` untuk berhenti.
PENTING: lakukan ini SEBELUM Langkah 2, karena setelah deploy
perbaikan defensif, errornya tidak muncul lagi di log.

## Langkah 2 — Deploy kode (perbaikan defensif)
```bash
npm run cf:deploy
```
Setelah ini endpoint tidak 500 lagi (kembali default kalau query
gagal). Catatan: kalau ternyata query-nya memang gagal, harga/komisi
channel yang tersimpan tidak akan terbaca (dipakai default) sampai
akar masalah dari Langkah 1 diperbaiki — jadi log itu tetap penting.

## Verifikasi
Buka APK → Kasir → tarik ke bawah: banner "Gagal memuat: Harga
channel" harus hilang dan harga/komisi channel tampil normal.
