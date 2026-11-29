"use client";

import { usePathname } from "next/navigation";
import { TransactionListLoading } from "@/components/TransactionListLoading";
import { PageListLoading, type PageLoadingConfig } from "@/components/PageListLoading";
import { DashboardLoading } from "@/components/DashboardLoading";

const pageConfigs: Record<string, PageLoadingConfig> = {
  "/biaya": { title: "Biaya / Pengeluaran", action: "Catat Biaya", search: "Cari nomor / kontak...", columns: ["No.", "Kontak", "Tanggal", "Status", "Total", "Sisa"], tabs: ["Semua", "Belum Dibayar", "Dibayar Sebagian", "Lunas"], summary: true },
  "/produk": { title: "Produk", action: "Tambah Produk", search: "Cari produk, SKU, barcode...", columns: ["SKU", "Nama Produk", "Tipe", "Kategori", "Satuan", "Harga Beli", "Harga Jual", "Aksi"] },
  "/kasir": { title: "Kasir POS", search: "Cari produk...", columns: ["Produk", "Harga", "Kategori"], tabs: ["Semua", "Kategori"], grid: true },
  "/inventori": { title: "Inventori / Persediaan", action: "Penyesuaian Stok", search: "Cari barang, SKU, atau gudang...", columns: ["SKU", "Bahan Baku / Barang Beli", "Gudang", "Qty Tersedia", "Min. Stok", "HPP Rata-rata", "Nilai Stok"], tabs: ["Stok Gudang", "Pergerakan Stok", "Daftar Gudang"], summary: true },
  "/kontak": { title: "Kontak", action: "Tambah Kontak", search: "Cari kontak...", columns: ["Nama", "Tipe Kontak", "Perusahaan", "Email", "Telepon", "Aksi"], tabs: ["Semua", "Pelanggan", "Supplier"] },
  "/kas-bank": { title: "Kas & Bank", action: "Tambah Kas & Bank", search: "Cari akun kas/bank...", columns: ["No.", "Tipe", "Tanggal", "Memo", "Jumlah", "Aksi"], summary: true },
  "/akun": { title: "Akun / Chart of Accounts (COA)", action: "Tambah Akun", search: "Cari kode atau nama akun...", columns: ["Kode", "Nama Akun", "Kategori", "Saldo Normal", "Saldo Saat Ini", "Aksi"] },
  "/jurnal": { title: "Jurnal Umum", action: "Tambah Jurnal Umum", search: "Cari nomor jurnal atau memo...", columns: ["No. Jurnal", "Tanggal", "Memo", "Debit", "Kredit"] },
  "/resep": { title: "Resep Menu (BOM)", search: "Cari menu...", columns: ["Menu", "Bahan Baku", "Kuantitas", "Satuan", "Biaya Resep"] },
  "/konversi": { title: "Konversi Satuan", search: "Cari barang yang dibeli...", columns: ["Barang", "Satuan Beli", "Satuan Pakai / Resep", "Konversi", "Aksi"] },
  "/laporan": { title: "Laporan", search: "Cari laporan...", columns: ["Kategori Laporan", "Nama Laporan", "Deskripsi"] },
  "/perusahaan": { title: "Daftar Perusahaan", action: "Tambah Perusahaan", columns: ["Nama Perusahaan", "Peran", "Tanggal Bergabung", "Status"] },
  "/pengaturan": { title: "Pengaturan", columns: ["Profil & Penguncian Periode", "Akun Saya", "Penomoran Otomatis", "Mapping Akun Default"] },
  "/pengaturan/karyawan": { title: "Karyawan", action: "Buat Akun Karyawan", columns: ["Nama", "Email", "Status", "Tanggal Dibuat", "Aksi"] },
  "/pengaturan/pemetaan-pembayaran": { title: "Pemetaan Pembayaran POS", columns: ["Metode Pembayaran POS", "Akun Kas / Bank", "Status"] },
  "/pengaturan/promo": { title: "Pengaturan Penjualan & Channel", search: "Cari produk...", columns: ["Produk / Menu", "Harga Jual", "Harga Channel", "Skema", "Status"] },
};

export function AppLoadingContent() {
  const pathname = usePathname();

  if (pathname === "/") return <DashboardLoading />;
  if (pathname === "/penjualan") return <TransactionListLoading kind="sales" />;
  if (pathname === "/pembelian") return <TransactionListLoading kind="purchases" />;
  if (pathname && pageConfigs[pathname]) return <PageListLoading config={pageConfigs[pathname]} />;

  return (
    <div className="space-y-4 p-4 lg:p-6 animate-pulse w-full max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-100">
        <div className="space-y-2">
          <div className="h-7 w-48 rounded-lg bg-slate-200" />
          <div className="h-4 w-72 rounded bg-slate-100" />
        </div>
        <div className="flex gap-2">
          <div className="h-9 w-24 rounded-lg bg-slate-200" />
          <div className="h-9 w-28 rounded-lg bg-slate-200" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 pt-2 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-20 rounded-xl border border-slate-200/60 bg-slate-100 p-3">
            <div className="mb-2 h-3 w-16 rounded bg-slate-200" />
            <div className="h-5 w-24 rounded bg-slate-200" />
          </div>
        ))}
      </div>

      <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-100 p-4">
          <div className="h-8 w-60 rounded-lg bg-slate-100" />
          <div className="h-8 w-20 rounded-lg bg-slate-100" />
        </div>
        <div className="divide-y divide-slate-100">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex items-center justify-between gap-4 p-4">
              <div className="flex-1 space-y-1.5">
                <div className="h-4 w-1/3 rounded bg-slate-200" />
                <div className="h-3 w-1/4 rounded bg-slate-100" />
              </div>
              <div className="h-4 w-20 rounded bg-slate-200" />
              <div className="h-4 w-16 rounded bg-slate-100" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
