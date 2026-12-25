import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

// Build statis Cloudflare Pages (migrasi tahap 1 + 2 + 3 + 4):
// halaman publik (/, /login, /daftar, /tracking) + kasir,
// pesanan-masuk, home + pembelian/biaya/penjualan (daftar, buat,
// detail, edit), kehadiran, riwayat-shift di pages-app/ memakai
// ulang komponen client
// dari src/components; data dari API Worker same-origin.
// Build Worker (npm run cf:build, OpenNext) TIDAK disentuh script ini.
// Output: pages-app/out (build output directory di dashboard Pages).

const root = process.cwd();
const pagesApp = path.join(root, "pages-app");
const outDir = path.join(pagesApp, "out");

// 1. Aset public yang sama persis dengan app Worker (ikon, sw.js, dll)
//    disalin ke pages-app/public supaya ikut static export.
const publicSrc = path.join(root, "public");
const publicDest = path.join(pagesApp, "public");
fs.rmSync(publicDest, { recursive: true, force: true });
fs.cpSync(publicSrc, publicDest, { recursive: true });
// favicon app Worker ada di src/app/favicon.ico, bukan public/.
const faviconSrc = path.join(root, "src/app/favicon.ico");
if (fs.existsSync(faviconSrc)) {
  fs.copyFileSync(faviconSrc, path.join(publicDest, "favicon.ico"));
}

// 2. Static export.
execSync("npx next build pages-app", {
  stdio: "inherit",
  cwd: root,
  env: { ...process.env, NODE_ENV: "production" },
});

// 3. _redirects: shell tracking untuk token dinamis + /beranda lama.
//    Sengaja TIDAK ada fallback /* ke /index.html: rute app yang belum
//    migrasi (mis. /pembelian, /laporan) harus 404 jujur di Pages,
//    bukan diam-diam menampilkan menu self order. _redirects Pages
//    TIDAK bisa proxy /api/* ke domain lain (dokumentasi Cloudflare:
//    proxying hanya URL relatif) — API tersambung same-origin lewat
//    Pages Function functions/api/[[path]].ts di root repo (folder
//    functions/ TIDAK masuk output statis; Cloudflare mengompilasinya
//    terpisah). User belum punya domain sendiri, jadi Worker route
//    <host>/api/* tidak dipakai (lihat DEPLOY-PAGES.md).
fs.writeFileSync(
  path.join(outDir, "_redirects"),
  [
    "# Tracking pelanggan: /tracking/[token] -> shell statis.",
    "# Tujuan bentuk direktori (/tracking/), BUKAN index.html:",
    "# wrangler/Pages menolak tujuan .../index.html sebagai infinite",
    "# loop (strip /index memicu aturan lagi) dan mengabaikannya.",
    "# token dibaca TrackingClient dari URL (URL tidak berubah).",
    "/tracking/* /tracking/ 200",
    "# Detail/edit tahap 3: /pembelian/[id](/edit) dst -> shell statis,",
    "# id dibaca client dari URL (URL tidak berubah). Aturan edit",
    "# sebelum detail. Placeholder :id (SATU segmen non-kosong),",
    "# BUKAN wildcard *: terbukti live 2026-12-23 wildcard menangkap",
    "# juga /penjualan/ (splat kosong) dan /penjualan/buat/ (aset",
    "# statis TIDAK menang dari _redirects), sehingga daftar dan",
    "# form buat disajikan shell detail -> bootstrap detail tanpa",
    "# id -> 404 'Data tidak ditemukan.' Placeholder tidak",
    "# menangkap segmen kosong; segmen 'buat' tetap tertangkap",
    "# aturan detail dan dijaga di PagesAppClient (id 'buat' ->",
    "# layar buat, id kosong -> layar daftar).",
    "# Varian trailing slash WAJIB ada: pages-app trailingSlash:true",
    "# membuat Link aplikasi menghasilkan /penjualan/<id>/, dan tanpa",
    "# aturan slash Pages menjawab 404 (terbukti live 2026-12-25:",
    "# /penjualan/abc123 200, /penjualan/abc123/ 404). Urutan:",
    "# edit (slash lalu polos) sebelum detail (slash lalu polos).",
    "# Placeholder tetap satu segmen, jadi daftar /penjualan/ tidak",
    "# tertangkap; /penjualan/buat/ tertangkap detail-slash dan",
    "# dijaga wrapper menjadi form buat.",
    "# Dokumen alur: /penjualan/penawaran/[id](/edit) dst -> shell",
    "# statis. WAJIB sebelum aturan detail generik modulnya; daftar",
    "# /penjualan/penawaran/ tertangkap aturan generik /penjualan/:id/",
    "# dan dijaga PagesAppClient (id segmen statis -> layar daftar),",
    "# sama pola overview. Varian trailing slash sama alasannya.",
    "/penjualan/penawaran/:id/edit/ /shell/penawaran-edit/ 200",
    "/penjualan/penawaran/:id/edit /shell/penawaran-edit/ 200",
    "/penjualan/penawaran/:id/ /shell/penawaran-detail/ 200",
    "/penjualan/penawaran/:id /shell/penawaran-detail/ 200",
    "/penjualan/pemesanan/:id/edit/ /shell/pemesanan-edit/ 200",
    "/penjualan/pemesanan/:id/edit /shell/pemesanan-edit/ 200",
    "/penjualan/pemesanan/:id/ /shell/pemesanan-detail/ 200",
    "/penjualan/pemesanan/:id /shell/pemesanan-detail/ 200",
    "/penjualan/pengiriman/:id/edit/ /shell/pengiriman-edit/ 200",
    "/penjualan/pengiriman/:id/edit /shell/pengiriman-edit/ 200",
    "/penjualan/pengiriman/:id/ /shell/pengiriman-detail/ 200",
    "/penjualan/pengiriman/:id /shell/pengiriman-detail/ 200",
    "/pembelian/pesanan/:id/edit/ /shell/pesanan-pembelian-edit/ 200",
    "/pembelian/pesanan/:id/edit /shell/pesanan-pembelian-edit/ 200",
    "/pembelian/pesanan/:id/ /shell/pesanan-pembelian-detail/ 200",
    "/pembelian/pesanan/:id /shell/pesanan-pembelian-detail/ 200",
    "/pembelian/pengiriman/:id/edit/ /shell/pengiriman-pembelian-edit/ 200",
    "/pembelian/pengiriman/:id/edit /shell/pengiriman-pembelian-edit/ 200",
    "/pembelian/pengiriman/:id/ /shell/pengiriman-pembelian-detail/ 200",
    "/pembelian/pengiriman/:id /shell/pengiriman-pembelian-detail/ 200",
    "/pembelian/:id/edit/ /shell/pembelian-edit/ 200",
    "/pembelian/:id/edit /shell/pembelian-edit/ 200",
    "/pembelian/:id/ /shell/pembelian-detail/ 200",
    "/pembelian/:id /shell/pembelian-detail/ 200",
    "/biaya/:id/edit/ /shell/biaya-edit/ 200",
    "/biaya/:id/edit /shell/biaya-edit/ 200",
    "/biaya/:id/ /shell/biaya-detail/ 200",
    "/biaya/:id /shell/biaya-detail/ 200",
    "/penjualan/:id/edit/ /shell/penjualan-edit/ 200",
    "/penjualan/:id/edit /shell/penjualan-edit/ 200",
    "/penjualan/:id/ /shell/penjualan-detail/ 200",
    "/penjualan/:id /shell/penjualan-detail/ 200",
    "# Detail kas-bank tahap 4: /kas-bank/[id] -> shell statis.",
    "/kas-bank/:id/ /shell/kas-bank-detail/ 200",
    "/kas-bank/:id /shell/kas-bank-detail/ 200",
    "# Pengalihan lama yang sama dengan app Worker.",
    "/beranda/ /home/ 302",
    "/beranda /home/ 302",
    "",
  ].join("\n"),
  "utf8"
);

// 4. _headers: aset build ber-hash boleh cache selamanya;
//    sw.js tidak boleh basi.
fs.writeFileSync(
  path.join(outDir, "_headers"),
  [
    "/_next/static/*",
    "  Cache-Control: public, max-age=31536000, immutable",
    "/sw.js",
    "  Cache-Control: no-cache",
    "",
  ].join("\n"),
  "utf8"
);

// 5. Verifikasi hasil: halaman tahap 1 + 2 + 3 + 4 wajib ada.
const required = [
  "index.html",
  "login/index.html",
  "daftar/index.html",
  "tracking/index.html",
  "kasir/index.html",
  "pesanan-masuk/index.html",
  "home/index.html",
  "pembelian/index.html",
  "pembelian/overview/index.html",
  "pembelian/buat/index.html",
  "biaya/index.html",
  "biaya/buat/index.html",
  "penjualan/index.html",
  "penjualan/overview/index.html",
  "penjualan/buat/index.html",
  "kehadiran/index.html",
  "riwayat-shift/index.html",
  "shell/pembelian-detail/index.html",
  "shell/pembelian-edit/index.html",
  "shell/biaya-detail/index.html",
  "shell/biaya-edit/index.html",
  "shell/penjualan-detail/index.html",
  "shell/penjualan-edit/index.html",
  "laporan/index.html",
  "laporan/pembelian-per-item/index.html",
  "laporan/pembelian-per-vendor/index.html",
  "laporan/penjualan-per-item/index.html",
  "laporan/penjualan-per-pelanggan/index.html",
  "produk/index.html",
  "pusat-harga/index.html",
  "resep/index.html",
  "pengaturan/index.html",
  "pengaturan/promo/index.html",
  "pengaturan/pemetaan-pembayaran/index.html",
  "pengaturan/karyawan/index.html",
  "kontak/index.html",
  "inventori/index.html",
  "kas-bank/index.html",
  "jurnal/index.html",
  "konversi/index.html",
  "perusahaan/index.html",
  "akun/index.html",
  "penggajian/index.html",
  "shell/kas-bank-detail/index.html",
  "penjualan/penawaran/index.html",
  "penjualan/penawaran/buat/index.html",
  "shell/penawaran-detail/index.html",
  "shell/penawaran-edit/index.html",
  "penjualan/pemesanan/index.html",
  "penjualan/pemesanan/buat/index.html",
  "shell/pemesanan-detail/index.html",
  "shell/pemesanan-edit/index.html",
  "penjualan/pengiriman/index.html",
  "penjualan/pengiriman/buat/index.html",
  "shell/pengiriman-detail/index.html",
  "shell/pengiriman-edit/index.html",
  "pembelian/pesanan/index.html",
  "pembelian/pesanan/buat/index.html",
  "shell/pesanan-pembelian-detail/index.html",
  "shell/pesanan-pembelian-edit/index.html",
  "pembelian/pengiriman/index.html",
  "pembelian/pengiriman/buat/index.html",
  "shell/pengiriman-pembelian-detail/index.html",
  "shell/pengiriman-pembelian-edit/index.html",
  "_redirects",
  "_headers",
  "sw.js",
  "manifest.webmanifest",
];
const missing = required.filter((f) => !fs.existsSync(path.join(outDir, f)));
// Proxy API same-origin wajib ada di root repo (bukan di output).
if (!fs.existsSync(path.join(root, "functions/api/[[path]].ts"))) {
  missing.push("functions/api/[[path]].ts (root repo)");
}
if (missing.length > 0) {
  console.error(`build:pages GAGAL, file output hilang: ${missing.join(", ")}`);
  process.exit(1);
}
console.log(`build:pages OK -> ${path.relative(root, outDir)} (${required.join(", ")})`);
