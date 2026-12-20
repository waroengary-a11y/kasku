# Deploy KASKU ke Cloudflare Pages

Tahap 1 + 2 + 3 + 4 migrasi Pages (21 Des 2026). Proyek Pages live:
`ayamary` (https://ayamary.pages.dev, dari GitHub
`waroengary-a11y/kasku` branch main, build `npm run build:pages`,
output `pages-app/out`). Proyek lama `kasku-pages` JANGAN dihapus
dulu sampai ayamary terbukti end-to-end.
Yang statis di Pages: `/` (menu self order), `/login`, `/daftar`,
`/tracking/[token]`, `/kasir`, `/pesanan-masuk`, `/home` (beranda kasir;
owner mobile /api/dashboard, owner desktop penuh
/api/dashboard?view=desktop, isMobileView dari UA server), tahap 3: `/pembelian` + `/biaya` (Belanja,
termasuk `/buat`, `/[id]`, `/[id]/edit`), `/penjualan` (termasuk
buat/detail/edit), `/kehadiran`, `/riwayat-shift`, dan tahap 4:
`/laporan` + 4 sub-laporan, `/produk`, `/pusat-harga`, `/resep`,
`/pengaturan` + `/promo` + `/pemetaan-pembayaran` + `/karyawan`,
`/kontak`, `/inventori`, `/kas-bank` + `/kas-bank/[id]`, `/jurnal`,
`/konversi`, `/perusahaan`, `/akun`, `/penggajian`. Menu yang
disembunyikan (penggajian, akun, jurnal, konversi,
pemetaan-pembayaran) tetap tersembunyi, hanya bisa via URL. Detail/edit
disajikan shell statis lewat `_redirects` (tujuan bentuk direktori,
bukan index.html — bentuk index.html ditolak Pages sebagai infinite
loop), id dibaca client dari URL. Data awal semua layar app dari
`GET /api/app/bootstrap?screen=...` (+ `&id=` untuk detail/edit).
API tetap Worker `kasku` yang sama persis (kontrak APK tidak berubah).
Build statis: app terpisah `pages-app/` memakai ulang komponen client
dari `src/components`; build Worker (`npm run cf:build`) tidak berubah.

## Alamat final sementara: ayamary.pages.dev (belum ada domain sendiri)

User BELUM membeli domain geprekary.com dan zona DNS-nya tidak ada,
jadi custom domain `pages.geprekary.com` / `www.geprekary.com` dan
Worker route `<host>/api/*` MUSTAHIL dipasang sekarang. Jangan
jadikan itu syarat apa pun. Alamat Pages final sementara adalah
https://ayamary.pages.dev. Domain sendiri = langkah opsional nanti
(bagian terakhir dokumen ini), bukan prasyarat.

## API same-origin lewat Pages Function (tanpa dashboard)

Halaman memanggil `/api/*` relatif. Di origin Pages, panggilan itu
ditangkap Pages Function `functions/api/[[path]].ts` (folder
`functions/` di ROOT repo; Cloudflare mengompilasinya terpisah dari
output statis `pages-app/out`) dan diteruskan ke Worker `kasku`:

- Default tanpa pengaturan dashboard apa pun: `fetch` ke
  https://kasku.waroengary.workers.dev, meneruskan method, header,
  body, dan cookie apa adanya; `Set-Cookie` diteruskan utuh, jadi
  cookie sesi menempel same-origin di ayamary.pages.dev (tanpa CORS,
  tanpa cookie third-party). Redirect ke origin workers.dev ditulis
  ulang ke origin Pages. `x-forwarded-host`/`x-forwarded-proto`/
  `x-forwarded-for` diteruskan supaya link tracking WhatsApp
  menunjuk ayamary.pages.dev, cookie `Secure` terpasang, dan rate
  limit membaca IP pengunjung asli.
- Opsional, lebih hemat: service binding di dashboard Pages
  `ayamary` -> Settings -> Bindings -> Add -> Service binding,
  variable name `API`, service `kasku`. Kode otomatis memakainya
  bila ada. Binding sengaja TIDAK dideklarasikan di `wrangler.jsonc`
  root: file itu milik Worker live (name `kasku`, main OpenNext);
  menambahkan `pages_build_output_dir` akan menjadikannya sumber
  kebenaran konfigurasi Pages dan menimpa pengaturan dashboard
  ayamary/kasku-pages. Jadi binding hanya lewat dashboard, dan
  proxy tetap jalan tanpanya.

Kuota jujur: request ke Pages Function DIHITUNG kuota Workers
(dokumentasi Pages pricing), sama seperti request API sebelumnya.
Yang gratis tanpa batas hanya halaman/aset statis yang tidak
memanggil Function — itu tujuan migrasi. Tanpa service binding,
satu panggilan API dihitung dua request Workers (Function + Worker
tujuan); dengan service binding dihitung satu. Volume toko
<100 transaksi/hari tetap jauh di bawah kuota 100 ribu/hari.

## Semua halaman app sudah migrasi (tahap 4 selesai di kode)

Seluruh halaman app kini statis di Pages; tombol Laporan di nav
kasir hidup. Sisa tahap 5 bersih-bersih: Worker hanya API (halaman
lama redirect ke Pages), hapus proyek dobel `kasku-pages`, pantau
meter. Itu menunggu tes end-to-end sesudah reset kuota.
`kasku.waroengary.workers.dev` tetap hidup sebagai alamat Worker
penuh + API APK + rollback.

## 1. Buat proyek Pages (sudah selesai, untuk referensi)

1. Workers & Pages -> Create -> Pages -> Connect to Git.
2. Pilih repo `waroengary-a11y/kasku`, branch `main`.
3. Build settings:
   - Framework preset: None
   - Build command: `npm run build:pages`
   - Build output directory: `pages-app/out`
   - Root directory: kosongkan (root repo; `npm install` jalan di
     root, dan folder `functions/` terbaca dari root)
4. Save and Deploy. Build pertama menghasilkan alamat
   `https://<nama-proyek>.pages.dev`. Nama `kasku` dan `geprekary`
   sudah dipakai orang lain (Cloudflare memberi suffix), jadi proyek
   final bernama `ayamary`.

## 2. Tes end-to-end di ayamary.pages.dev

Sesudah push yang memuat `functions/api/[[path]].ts`, Pages build
otomatis dari GitHub. Tes (tunggu kuota Workers reset 07.00 WIB bila
masih 429):

- Menu self order tampil (foto + harga), buat pesanan tes.
- Link tracking dari layar sukses/WhatsApp membuka
  `https://ayamary.pages.dev/tracking/[token]` dan status berubah
  setelah kasir proses.
- `/login` kasir berhasil -> diarahkan ke `/kasir` statis, menu +
  harga + foto tampil, buka shift, checkout tunai/QRIS/split, cetak
  struk. Login owner -> `/home`. Sesi bertahan sesudah refresh
  (cookie same-origin).
- `/home` beranda kasir angka sama seperti APK; owner desktop
  dashboard 9 widget penuh, owner mobile 4 widget; nav bawah
  Beranda-Belanja-Kasir-Pesanan-Laporan + balon tampil.
- Tahap 4: laporan + 4 sub-laporan, produk, pusat-harga, resep,
  pengaturan/promo (simpan promo tidak menghapus
  recipes/konversi/pemetaan), karyawan (non-owner -> /home),
  kontak, inventori, kas-bank + detail (refresh URL detail),
  jurnal, konversi + pemetaan via URL langsung (menu tetap
  tersembunyi), perusahaan, akun, penggajian.
- Belanja: `/pembelian` daftar + tab Biaya, buat pembelian (akun kas
  shift terkunci untuk kasir), buka detail, edit, catat pembayaran;
  sama untuk `/biaya`. `/penjualan` daftar/buat/detail/edit.
  `/kehadiran` dan `/riwayat-shift` tampil. Refresh langsung di URL
  detail/edit tidak 404.
- `/pesanan-masuk` daftar pesanan tampil, terima -> siap ->
  dibayar & diserahkan, badge nav berubah.
- `/daftar` tampil.
- Pantau meter Workers request/hari: halaman statis tidak dihitung,
  hanya `/api/*` yang dihitung.

## 3. Domain sendiri (OPSIONAL, nanti bila sudah beli domain)

Bukan syarat jalan. Bila nanti domain (mis. geprekary.com) dibeli
dan zonanya masuk akun Cloudflare yang sama, barulah bisa:

1. Proyek Pages `ayamary` -> Custom domains -> tambah domainnya,
   tunggu Active. Proxy Function tetap bekerja apa adanya di domain
   itu (link tracking mengikuti host; perbarui allowlist
   `x-forwarded-host` di `src/lib/request-origin.ts`).
2. Atau Worker route `<host>/api/*` menggantikan Function untuk
   menghemat satu request per panggilan API. Pilih salah satu,
   jangan dua-duanya.
3. `kasku.waroengary.workers.dev` dan `ayamary.pages.dev` biarkan
   hidup (rollback + API APK).

## Rollback

- Proxy API: hapus `functions/api/[[path]].ts` (push) — halaman
  statis tetap tampil, `/api/*` kembali 404 di Pages; Worker/APK
  tidak terpengaruh. Service binding `API` boleh dihapus di
  dashboard Pages kapan saja, proxy jatuh kembali ke fetch.
- Kode: halaman tracking versi client fetch juga jalan di Worker,
  jadi rollback tidak butuh rollback kode lain.
- API/D1/R2 tidak pernah pindah, jadi rollback hanya soal routing,
  bukan data.
