"use client";

import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  ArrowRightLeft,
  BarChart3,
  Menu,
  Plus,
  Printer,
  ScanBarcode,
  Search,
  ShoppingCart,
  Star,
  Wallet,
} from "lucide-react";
import { TransactionListLoading } from "@/components/TransactionListLoading";
import { PageListLoading, type PageLoadingConfig } from "@/components/PageListLoading";
import { DashboardLoading } from "@/components/DashboardLoading";

// Kerangka loading per layar: judul/tombol/kontrol/kolom diambil
// dari komponen layar aslinya (SalesClient, PurchasesClient,
// ExpensesClient, ProductsClient, CashBankClient, ReportsClient,
// DashboardClient, PosClient), bukan kotak skeleton generik.
// Dipakai Worker (src/app/loading.tsx) dan Pages
// (PagesAppClient.LoadingScreen) supaya bentuknya sama.

const pageConfigs: Record<string, PageLoadingConfig> = {
  "/biaya": {
    title: "Biaya",
    action: "Tambah",
    href: "/biaya/buat",
    search: "Cari nomor / penerima...",
    columns: ["Tanggal", "Nomor", "Penerima", "Status", "Sisa Tagihan", "Total", ""],
    rightColumns: ["Sisa Tagihan", "Total"],
    tabs: ["Semua", "Belum Dibayar", "Dibayar Sebagian", "Lunas", "Lainnya"],
    checkbox: true,
    summaryLabels: ["Total Biaya Bulan Ini", "Belum Dibayar", "Jatuh Tempo", "Lunas Bulan Ini"],
    mobileSummaryLabels: ["Utang Biaya", "Total Dibayar"],
    mobileSegmented: { labels: ["Pembelian", "Biaya"], active: "Biaya" },
    fabLabel: "Catat Biaya Baru",
  },
  "/produk": {
    title: "Produk",
    subtitle: "Kelola daftar barang dagang, jasa, harga beli/jual, dan kategori produk.",
    action: "Tambah Produk",
    secondaryActions: ["Kategori"],
    search: "Cari nama produk, SKU, atau barcode...",
    selectLabel: "Semua Kategori",
    columns: ["SKU", "Nama Produk", "Tipe", "Kategori", "Satuan", "Harga Beli", "Harga Dasar", "Aksi"],
    rightColumns: ["Harga Beli", "Harga Dasar", "Aksi"],
    tabs: ["Semua", "Menu Dijual", "Bahan Baku", "Resep Dasar"],
    summaryLabels: ["Menu Dijual", "Bahan Baku (Dibeli)", "Resep Dasar"],
  },
  "/inventori": { title: "Inventori / Persediaan", action: "Penyesuaian Stok", search: "Cari barang, SKU, atau gudang...", columns: ["SKU", "Bahan Baku / Barang Beli", "Gudang", "Qty Tersedia", "Min. Stok", "HPP Rata-rata", "Nilai Stok"], tabs: ["Stok Gudang", "Pergerakan Stok", "Daftar Gudang"] },
  "/kontak": { title: "Kontak", action: "Tambah Kontak", search: "Cari kontak...", columns: ["Nama", "Tipe Kontak", "Perusahaan", "Email", "Telepon", "Aksi"], tabs: ["Semua", "Pelanggan", "Supplier"] },
  "/akun": { title: "Akun / Chart of Accounts (COA)", action: "Tambah Akun", search: "Cari kode atau nama akun...", columns: ["Kode", "Nama Akun", "Kategori", "Saldo Normal", "Saldo Saat Ini", "Aksi"] },
  "/jurnal": { title: "Jurnal Umum", action: "Tambah Jurnal Umum", search: "Cari nomor jurnal atau memo...", columns: ["No. Jurnal", "Tanggal", "Memo", "Debit", "Kredit"] },
  "/resep": { title: "Resep Menu (BOM)", search: "Cari menu...", columns: ["Menu", "Bahan Baku", "Kuantitas", "Satuan", "Biaya Resep"] },
  "/konversi": { title: "Konversi Satuan", search: "Cari barang yang dibeli...", columns: ["Barang", "Satuan Beli", "Satuan Pakai / Resep", "Konversi", "Aksi"] },
  "/perusahaan": { title: "Daftar Perusahaan", action: "Tambah Perusahaan", columns: ["Nama Perusahaan", "Peran", "Tanggal Bergabung", "Status"] },
  "/pengaturan": { title: "Pengaturan", columns: ["Profil & Penguncian Periode", "Akun Saya", "Penomoran Otomatis", "Mapping Akun Default"] },
  "/pengaturan/karyawan": { title: "Karyawan", action: "Buat Akun Karyawan", columns: ["Nama", "Email", "Status", "Tanggal Dibuat", "Aksi"] },
  "/pengaturan/pemetaan-pembayaran": { title: "Pemetaan Pembayaran POS", columns: ["Metode Pembayaran POS", "Akun Kas / Bank", "Status"] },
  "/pengaturan/promo": { title: "Pengaturan Penjualan & Channel", search: "Cari produk...", columns: ["Produk / Menu", "Harga Jual", "Harga Channel", "Skema", "Status"] },
};

function Bar({ className }: { className: string }) {
  return <span className={`block h-3.5 animate-pulse rounded-full bg-slate-200 ${className}`} />;
}

// Kasir POS (PosClient): header biru mobile / top bar desktop,
// tab channel Dine In/GoFood/GrabFood/ShopeeFood, cari produk,
// chip kategori "Semua", kartu menu, panel Pesanan di desktop.
function PosLoading() {
  const channels = ["Dine In", "GoFood", "GrabFood", "ShopeeFood"];
  return (
    <div className="flex min-h-full flex-col bg-[#eef2ff] lg:bg-slate-100" aria-label="Memuat kasir" aria-busy="true">
      <header className="sticky top-0 z-30 flex items-center gap-3 bg-[#1d4ed8] px-3 py-3 text-white lg:hidden">
        <ArrowLeft size={24} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xl font-extrabold leading-tight">Kasir POS</div>
          <div className="truncate text-xs text-white/85">Transaksi Penjualan</div>
        </div>
        <Menu size={22} />
      </header>
      <header className="sticky top-0 z-30 hidden items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:flex">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600">
            <ArrowLeft className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-bold leading-tight text-slate-900">Kasir POS</h1>
            <p className="truncate text-xs text-slate-500">Pilih produk untuk membuat transaksi</p>
          </div>
        </div>
        <div className="flex items-center gap-1 rounded-2xl border border-slate-200 bg-slate-100 p-1">
          {channels.map((label, index) => (
            <span
              key={label}
              className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold ${
                index === 0 ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
              }`}
            >
              {label}
            </span>
          ))}
        </div>
      </header>

      <div className="flex flex-1 flex-col lg:flex-row">
        <div className="flex-1 space-y-3 p-3 lg:p-6">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3.5 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-slate-400 lg:block" />
              <input
                readOnly
                disabled
                placeholder="Cari produk atau SKU..."
                className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-4 pr-4 text-sm shadow-xs lg:rounded-lg lg:py-2 lg:pl-10"
              />
            </div>
            <span className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white px-3 text-slate-600 lg:hidden">
              <ScanBarcode size={22} />
            </span>
          </div>
          <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
            <span className="whitespace-nowrap rounded-full bg-[#2563eb] px-3.5 py-1.5 text-xs font-bold text-white">
              Semua
            </span>
            {Array.from({ length: 4 }, (_, i) => (
              <span key={i} className="h-7 w-24 shrink-0 animate-pulse rounded-full bg-white" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <article key={i} className="flex gap-3 rounded-2xl border border-slate-100 bg-white p-3 shadow-xs">
                <span className="h-[72px] w-[72px] shrink-0 animate-pulse rounded-xl bg-slate-200" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Bar className="w-4/5" />
                  <Bar className="h-3 w-3/5 bg-slate-100" />
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <Bar className="w-20" />
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#eff6ff] px-3 py-1.5 text-xs font-bold text-[#2563eb]">
                      <ShoppingCart size={14} /> Tambah
                    </span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>

        <aside className="hidden w-[380px] shrink-0 border-l border-slate-200 bg-white p-5 lg:block">
          <h2 className="text-base font-bold text-slate-900">Pesanan</h2>
          <div className="mt-6 space-y-3">
            <Bar className="w-2/3" />
            <Bar className="w-1/2 bg-slate-100" />
          </div>
          <p className="mt-8 text-center text-sm text-slate-400">Keranjang masih kosong</p>
          <div className="mt-10 space-y-2 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-500">Total</span>
              <Bar className="w-24" />
            </div>
            <span className="block rounded-xl bg-blue-600 py-3 text-center text-sm font-bold text-white opacity-80">
              Bayar
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}

// Laporan (ReportsClient): direktori laporan berkelompok.
const reportGroups: Array<{ title: string; items: string[] }> = [
  { title: "Finansial", items: ["Neraca", "Arus Kas", "Proyeksi Arus Kas", "Laba Rugi", "Perubahan Modal", "Ringkasan Eksekutif", "Hutang Piutang per Kontak"] },
  { title: "Akuntansi", items: ["Ringkasan Bank", "Buku Besar", "Buku Besar Pembantu", "Jurnal", "Trial Balance"] },
  { title: "Penjualan", items: ["Detail Penjualan", "Umur Piutang", "Laporan Piutang Pelanggan", "Tagihan Pelanggan", "Profitabilitas Produk", "Penjualan per Produk"] },
  { title: "Pembelian", items: ["Detail Pembelian", "Umur Hutang", "Laporan Hutang Vendor", "Tagihan Vendor", "Pembelian per Produk", "Pembelian per Vendor"] },
];

function ReportsLoading() {
  return (
    <div className="space-y-4 pb-8 lg:space-y-6" aria-label="Memuat laporan" aria-busy="true">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="hidden text-2xl font-bold text-slate-900 lg:block">Laporan</h1>
        <div className="relative w-full lg:w-72">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            readOnly
            disabled
            placeholder="Cari laporan..."
            className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm shadow-xs lg:rounded-lg lg:border-slate-300 lg:py-2 lg:shadow-none"
          />
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2 lg:gap-6">
        {reportGroups.map((group) => (
          <div key={group.title} className="space-y-2">
            <h2 className="px-1 text-xs font-bold uppercase tracking-wider text-slate-500 lg:px-0 lg:text-sm lg:normal-case lg:tracking-normal lg:text-slate-900">
              {group.title}
            </h2>
            <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-xs lg:rounded-xl lg:border-slate-200">
              {group.items.map((label) => (
                <div key={label} className="flex items-center gap-3.5 px-4 py-3.5 lg:px-5">
                  <Star className="h-4 w-4 shrink-0 text-blue-400" />
                  <span className="truncate text-sm font-semibold text-slate-800 lg:font-medium lg:text-blue-600">
                    {label}
                  </span>
                  <Bar className="ml-auto h-3 w-10 bg-slate-100 lg:hidden" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Kas & Bank (CashBankClient + CashMovementsList): kartu akun
// berlabel saldo + grafik, lalu log mutasi berfilter tanggal.
function CashBankLoading() {
  const presets = ["Semua", "Hari Ini", "Kemarin", "7 Hari Terakhir", "Bulan Ini", "Tanggal Bebas"];
  const totals = ["Total Masuk", "Total Keluar", "Neto", "Mutasi"];
  return (
    <div className="space-y-4 pb-20 lg:space-y-5 lg:pb-0" aria-label="Memuat kas dan bank" aria-busy="true">
      {/* Mobile */}
      <div className="space-y-4 lg:hidden">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            readOnly
            disabled
            placeholder="Cari akun kas / bank..."
            className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm shadow-xs"
          />
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <span className="flex items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 shadow-xs">
            <ArrowRightLeft className="h-4 w-4 text-blue-600" /> Transfer / Terima
          </span>
          <span className="flex items-center justify-center gap-1.5 rounded-2xl bg-blue-600 px-3 py-2.5 text-xs font-semibold text-white shadow-xs">
            <Plus className="h-4 w-4" /> Akun Kas &amp; Bank
          </span>
        </div>
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-white p-4 shadow-xs">
            <div className="flex min-w-0 items-center gap-3">
              <span className="h-11 w-11 shrink-0 animate-pulse rounded-xl bg-blue-50" />
              <div className="space-y-2">
                <Bar className="w-32 max-w-full" />
                <Bar className="h-3 w-20 bg-slate-100" />
              </div>
            </div>
            <div className="space-y-1.5 text-right">
              <div className="text-[10px] text-slate-400">Saldo KASKU</div>
              <Bar className="ml-auto w-24" />
            </div>
          </div>
        ))}
      </div>

      {/* Desktop */}
      <div className="hidden space-y-5 lg:block">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-2xl font-bold text-slate-900">Kas &amp; Bank</h1>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700">
              <BarChart3 className="h-3.5 w-3.5" /> Laporan
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700">
              <ArrowRightLeft className="h-3.5 w-3.5" /> Transfer / Terima / Kirim
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white">
              <Plus className="h-3.5 w-3.5" /> Tambah Kas &amp; Bank
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700">
              <Printer className="h-3.5 w-3.5" /> Print
            </span>
          </div>
        </div>
        <div className="flex justify-end">
          <div className="relative w-64">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              readOnly
              disabled
              placeholder="Cari akun kas/bank..."
              className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-sm"
            />
          </div>
        </div>
        {Array.from({ length: 2 }, (_, i) => (
          <div key={i} className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-2">
                <Bar className="w-44" />
                <Bar className="h-3 w-24 bg-slate-100" />
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-white opacity-80">
                <Wallet className="h-3.5 w-3.5" /> Atur Akun
              </span>
            </div>
            <div className="grid grid-cols-12 items-center gap-6">
              <div className="col-span-3 space-y-5 py-2 text-center">
                <div>
                  <div className="text-lg font-bold text-slate-900">0</div>
                  <div className="text-xs text-slate-400">Saldo di bank</div>
                </div>
                <div>
                  <Bar className="mx-auto h-5 w-32" />
                  <div className="mt-1 text-xs text-slate-400">Saldo di KASKU</div>
                </div>
              </div>
              <div className="col-span-9 flex h-[140px] items-end gap-2 border-b border-slate-100 px-2">
                {[38, 56, 44, 66, 52, 74, 60, 82, 68, 78, 64, 86].map((height, bar) => (
                  <div
                    key={bar}
                    className="flex-1 animate-pulse rounded-t-md bg-slate-200"
                    style={{ height: `${height}%` }}
                  />
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Log mutasi */}
      <section className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-xs lg:rounded-xl lg:border-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3.5 lg:border-slate-200 lg:px-5">
          <h2 className="text-sm font-bold text-slate-900">Riwayat Mutasi Kas &amp; Bank</h2>
          <select
            disabled
            aria-label="Filter akun"
            className="max-w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            defaultValue="Semua Akun"
          >
            <option>Semua Akun</option>
          </select>
        </div>
        <div className="space-y-2.5 border-b border-slate-100 px-4 py-3 lg:border-slate-200 lg:px-5">
          <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
            {presets.map((label, index) => (
              <span
                key={label}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold ${
                  index === 0
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-slate-300 bg-white text-slate-700"
                }`}
              >
                {label}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
            {totals.map((label) => (
              <div key={label} className="rounded-xl bg-slate-50 px-3 py-2">
                <div className="text-[10px] font-bold uppercase text-slate-500">{label}</div>
                <Bar className="mt-1 w-20" />
              </div>
            ))}
          </div>
        </div>
        <ul className="divide-y divide-slate-100">
          {Array.from({ length: 5 }, (_, i) => (
            <li key={i} className="flex items-start justify-between gap-3 px-4 py-3 lg:px-5">
              <div className="min-w-0 space-y-2">
                <Bar className="w-40 max-w-full" />
                <Bar className="h-3 w-56 max-w-full bg-slate-100" />
              </div>
              <Bar className="w-24 shrink-0" />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// Detail/buat/edit dokumen: judul modul asli + kartu isi + riwayat
// pembayaran (detail) berbentuk baris, bukan kotak kosong.
function DocumentLoading({ pathname }: { pathname: string }) {
  const segments = pathname.split("/").filter(Boolean);
  const [section, id, action] = segments;
  const moduleTitle =
    section === "penjualan"
      ? "Tagihan"
      : section === "pembelian"
        ? "Tagihan Pembelian"
        : section === "biaya"
          ? "Biaya / Pengeluaran"
          : section === "kas-bank"
            ? "Kas & Bank"
            : "KASKU";
  const isCreate = id === "buat";
  const isEdit = action === "edit";
  const title = isCreate
    ? section === "biaya"
      ? "Catat Biaya Baru"
      : `Tambah ${moduleTitle}`
    : isEdit
      ? `Edit ${section === "biaya" ? "Biaya" : moduleTitle}`
      : moduleTitle;
  return (
    <div className="space-y-5" aria-label="Memuat" aria-busy="true">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
          {!isCreate && !isEdit && <Bar className="w-40" />}
        </div>
        <Bar className="h-9 w-28 rounded-lg" />
      </div>
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="space-y-2">
              <Bar className="h-3 w-24 bg-slate-100" />
              <Bar className="h-9 w-full rounded-lg" />
            </div>
          ))}
        </div>
        <div className="overflow-x-auto border-t border-slate-100 pt-4">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
              <tr>
                {["Item", "Qty", "Harga", "Total"].map((column) => (
                  <th key={column} className={`whitespace-nowrap px-4 py-3 ${column === "Total" ? "text-right" : ""}`}>
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {Array.from({ length: 4 }, (_, row) => (
                <tr key={row}>
                  <td className="px-4 py-4"><Bar className="w-40 max-w-full" /></td>
                  <td className="px-4 py-4"><Bar className="w-12" /></td>
                  <td className="px-4 py-4"><Bar className="w-24" /></td>
                  <td className="px-4 py-4"><Bar className="ml-auto w-24" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end">
          <div className="w-64 space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-500">Total</span>
              <Bar className="w-28" />
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-500">Sisa Tagihan</span>
              <Bar className="w-28" />
            </div>
          </div>
        </div>
      </section>
      {!isCreate && !isEdit && section !== "kas-bank" && (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:p-6">
          <h2 className="font-bold text-slate-900">Riwayat Pembayaran</h2>
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <Bar className="w-48 max-w-full" />
              <Bar className="w-24" />
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

export function AppLoadingContent() {
  const rawPathname = usePathname() || "/";
  // Pages menyajikan daftar sebagai /pembelian/ (trailing slash);
  // normalisasi supaya kerangka daftar yang tampil, bukan generik.
  const pathname = rawPathname.length > 1 ? rawPathname.replace(/\/+$/, "") : rawPathname;

  if (pathname === "/" || pathname === "/home") return <DashboardLoading />;
  if (pathname === "/kasir") return <PosLoading />;
  if (pathname === "/penjualan") return <TransactionListLoading kind="sales" />;
  if (pathname === "/pembelian") return <TransactionListLoading kind="purchases" />;
  if (pathname === "/laporan") return <ReportsLoading />;
  if (pathname === "/kas-bank") return <CashBankLoading />;
  if (pageConfigs[pathname]) return <PageListLoading config={pageConfigs[pathname]} />;
  if (/^\/(penjualan|pembelian|biaya|kas-bank)\//.test(pathname)) {
    return <DocumentLoading pathname={pathname} />;
  }

  return (
    <div className="w-full space-y-4" aria-label="Memuat" aria-busy="true">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Bar className="h-7 w-48 rounded-lg" />
        <Bar className="h-9 w-32 rounded-lg" />
      </div>
      <section className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center justify-between gap-4 p-4">
            <div className="flex-1 space-y-2">
              <Bar className="w-1/3" />
              <Bar className="h-3 w-1/4 bg-slate-100" />
            </div>
            <Bar className="w-24" />
          </div>
        ))}
      </section>
    </div>
  );
}
