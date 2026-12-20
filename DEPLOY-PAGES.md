# Deploy KASKU ke Cloudflare Pages

Tahap 1 + 2 migrasi Pages (21 Des 2026). Proyek Pages live:
`ayamary` (https://ayamary.pages.dev, dari GitHub
`waroengary-a11y/kasku` branch main, build `npm run build:pages`,
output `pages-app/out`). Proyek lama `kasku-pages` JANGAN dihapus
dulu sampai ayamary terbukti end-to-end.
Yang statis di Pages: `/` (menu self order), `/login`, `/daftar`,
`/tracking/[token]`, `/kasir`, `/pesanan-masuk`, `/home` (beranda
kasir; owner sementara tampilan mobile /api/dashboard, desktop
penuh tahap 4). Data awal kasir/pesanan/home dari
`GET /api/app/bootstrap?screen=...`.
API tetap Worker `kasku` yang sama persis (kontrak APK tidak berubah).
Build statis: app terpisah `pages-app/` memakai ulang komponen client
dari `src/components`; build Worker (`npm run cf:build`) tidak berubah.

## PENTING sebelum pindah domain www

JANGAN pindahkan `www.geprekary.com` ke Pages sekarang. Kasir,
pesanan masuk, dan beranda sudah migrasi, tapi halaman app lain
(Belanja/pembelian, laporan, produk, pengaturan, dll — tahap 3-4)
di Pages masih 404 jujur, termasuk tombol Belanja + Laporan di nav
kasir. Pindah www baru aman setelah tahap 3-4 selesai.

Urutan aman: buat proyek Pages -> tes di subdomain khusus ->
migrasi tahap berikutnya -> terakhir pindah www.

## 1. Buat proyek Pages (dashboard Cloudflare)

1. Workers & Pages -> Create -> Pages -> Connect to Git.
2. Pilih repo `waroengary-a11y/kasku`, branch `main`.
3. Build settings:
   - Framework preset: None
   - Build command: `npm run build:pages`
   - Build output directory: `pages-app/out`
   - Root directory: kosongkan (root repo; `npm install` jalan di root)
4. Save and Deploy. Build pertama menghasilkan alamat
   `https://<nama-proyek>.pages.dev`.

Catatan: di alamat `ayamary.pages.dev` halaman tampil, TAPI panggilan
`/api/*` relatif akan 404: `_redirects` Pages tidak bisa proxy ke
domain lain (dokumentasi Cloudflare: proxying hanya URL relatif),
dan Worker route hanya bisa dipasang di zona sendiri
(geprekary.com), bukan pages.dev. Alternatif API cross-origin +
CORS ditolak: cookie sesi jadi third-party (rawan diblokir browser)
dan semua fetch butuh credentials include. Cara aman = same-origin
subdomain tes di langkah 2. Di pages.dev menu kosong / kasir error
muat data itu wajar, bukan error build.

## 2. Subdomain tes + Worker route API (verifikasi end-to-end)

Supaya halaman Pages dan API satu origin (cookie JWT same-site,
tanpa CORS), pasang subdomain tes, mis. `pages.geprekary.com`:

1. Workers & Pages -> proyek Pages `ayamary` -> Custom domains ->
   Set up a custom domain -> `pages.geprekary.com` (DNS dibuatkan
   Cloudflare; tunggu status Active).
2. Workers & Pages -> Worker `kasku` -> Settings -> Domains & Routes
   -> Add -> Route: `pages.geprekary.com/api/*` (zone geprekary.com).
   Route Worker yang lebih spesifik menang atas Pages di hostname
   yang sama, jadi `/api/*` ke Worker, sisanya ke Pages.
3. Tes di `https://pages.geprekary.com`:
   - Menu self order tampil (foto + harga), buat pesanan tes.
   - Link tracking dari layar sukses/WhatsApp membuka
     `/tracking/[token]` dan status berubah setelah kasir proses.
   - `/login` kasir berhasil -> diarahkan ke `/kasir` statis, menu
     + harga + foto tampil, buka shift, checkout tunai/QRIS/split,
     cetak struk. Login owner -> `/home`.
   - `/home` beranda kasir angka sama seperti APK; nav bawah
     Beranda-Belanja-Kasir-Pesanan-Laporan + balon tampil (Belanja
     dan Laporan masih 404 sampai tahap 3-4).
   - `/pesanan-masuk` daftar pesanan tampil, terima -> siap ->
     dibayar & diserahkan, badge nav berubah.
   - `/daftar` tampil.

## 3. Pindah domain www (NANTI, setelah halaman app migrasi)

1. Proyek Pages -> Custom domains -> tambah `www.geprekary.com`.
   Bila www sekarang menempel ke Worker sebagai custom domain,
   lepas dulu dari Worker (Settings -> Domains & Routes) supaya
   bisa dipasang ke Pages.
2. Worker `kasku` -> Domains & Routes -> Add -> Route:
   `www.geprekary.com/api/*`.
3. `kasku.waroengary.workers.dev` biarkan hidup (rollback + API APK).
4. Tes: menu publik, pesan sungguhan, link tracking WhatsApp lama,
   login kasir, checkout. Pantau meter Workers request/hari.

## Rollback

- Subdomain tes: hapus route `pages.geprekary.com/api/*` dan/atau
  custom domain Pages-nya. Tidak ada yang berubah di www/Worker.
- Sesudah www pindah: lepas custom domain www dari Pages, pasang
  kembali sebagai custom domain Worker `kasku`, hapus route
  `www.geprekary.com/api/*`. API/D1/R2 tidak pernah pindah, jadi
  rollback hanya soal routing domain, bukan data.
- Kode: halaman tracking versi client fetch juga jalan di Worker,
  jadi rollback domain tidak butuh rollback kode.
