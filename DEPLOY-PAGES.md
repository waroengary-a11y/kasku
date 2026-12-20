# Deploy Halaman Publik KASKU ke Cloudflare Pages

Tahap Persiapan + Tahap 1 migrasi Pages (21 Des 2026).
Yang statis di Pages: `/` (menu self order), `/login`, `/daftar`,
`/tracking/[token]` (shell statis + fetch API).
API tetap Worker `kasku` yang sama persis (kontrak APK tidak berubah).
Build statis: app terpisah `pages-app/` memakai ulang komponen client
dari `src/components`; build Worker (`npm run cf:build`) tidak berubah.

## PENTING sebelum pindah domain www

JANGAN pindahkan `www.geprekary.com` ke Pages sekarang. Halaman app
(`/home`, `/kasir`, `/pesanan-masuk`, laporan, dll) belum migrasi:
di Pages rute itu 404, dan login dari Pages akan redirect ke `/home`
yang 404. Pindah domain www baru aman setelah tahap kasir/home
selesai, atau bila web app memang sengaja hanya lewat
`kasku.waroengary.workers.dev` + APK.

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

Catatan: di alamat `*.pages.dev` halaman tampil, TAPI panggilan
`/api/*` relatif akan 404 (Pages `_redirects` tidak bisa proxy ke
domain lain). Menu akan kosong di pages.dev — itu wajar, bukan error
build. Verifikasi end-to-end memakai subdomain tes di langkah 2.

## 2. Subdomain tes + Worker route API (verifikasi end-to-end)

Supaya halaman Pages dan API satu origin (cookie JWT same-site,
tanpa CORS), pasang subdomain tes, mis. `pages.geprekary.com`:

1. Proyek Pages -> Custom domains -> Set up a custom domain ->
   `pages.geprekary.com` (DNS dibuatkan Cloudflare).
2. Workers & Pages -> Worker `kasku` -> Settings -> Domains & Routes
   -> Add -> Route: `pages.geprekary.com/api/*` (zone geprekary.com).
   Route Worker yang lebih spesifik menang atas Pages di hostname
   yang sama, jadi `/api/*` ke Worker, sisanya ke Pages.
3. Tes di `https://pages.geprekary.com`:
   - Menu self order tampil (foto + harga), buat pesanan tes.
   - Link tracking dari layar sukses/WhatsApp membuka
     `/tracking/[token]` dan status berubah setelah kasir proses.
   - `/login` berhasil login (cookie ter-set di subdomain ini);
     sesudah login browser diarahkan ke `/home` yang MASIH 404 di
     Pages — wajar di tahap ini, jangan kaget. Sesi/cookie-nya yang
     diverifikasi, dashboard menyusul tahap berikutnya.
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
