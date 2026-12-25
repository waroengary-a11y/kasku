import Link from "next/link";
import { BarChart3, BookOpen, ChevronDown, Filter, MoreVertical, Plus, Printer, Search, SlidersHorizontal } from "lucide-react";

// Kerangka loading Penjualan/Pembelian berbentuk layar aslinya
// (SalesClient/PurchasesClient, pola Kledo): kartu putih, judul
// besar, tombol Laporan/Tambah/Print, cari + rentang tanggal, tab
// status, header kolom tabel asli, baris skeleton tipis per kolom.
// Penjualan didahului bagian "Penjualan per Channel" seperti aslinya.

type TransactionKind = "sales" | "purchases";

const salesStatuses = ["Semua", "Belum Dibayar", "Dibayar Sebagian", "Lunas", "Jatuh Tempo", "Lainnya"];
const purchaseStatuses = ["Semua", "Belum Dibayar", "Dibayar Sebagian", "Lunas", "Lainnya"];
const salesGroups = ["Offline", "GoFood", "GrabFood", "ShopeeFood", "Tagihan Manual"];

function Bar({ className }: { className: string }) {
  return <span className={`block h-3.5 animate-pulse rounded-full bg-slate-200 ${className}`} />;
}

function SalesChannelLoading() {
  return (
    <section className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs" aria-label="Memuat penjualan per channel">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-extrabold text-slate-900">Penjualan per Channel</h2>
        <input
          type="date"
          disabled
          aria-label="Tanggal kumpulan penjualan"
          className="min-h-9 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
        />
        <Bar className="w-44 max-w-full" />
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
        {salesGroups.map((label) => (
          <div key={label} className="rounded-2xl border border-slate-200 bg-white p-3">
            <div className="text-sm font-extrabold text-slate-900">{label}</div>
            <Bar className="mt-2 h-5 w-28" />
            <Bar className="mt-2 h-3 w-20 bg-slate-100" />
            <div className="mt-2 space-y-1 border-t border-slate-100 pt-2">
              <Bar className="h-3 w-full bg-slate-100" />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function TransactionListLoading({ kind }: { kind: TransactionKind }) {
  const isPurchase = kind === "purchases";
  const title = isPurchase ? "Tagihan Pembelian" : "Tagihan";
  const description = isPurchase ? "Daftar Tagihan Pembelian" : "Daftar Tagihan Penjualan";
  const createHref = isPurchase ? "/pembelian/buat" : "/penjualan/buat";
  const searchPlaceholder = isPurchase ? "Cari nomor / supplier..." : "Cari nomor / pelanggan...";
  const statuses = isPurchase ? purchaseStatuses : salesStatuses;
  const columns = isPurchase
    ? ["No Urut", "Nomor", "Vendor", "Tanggal", "Tgl. Jatuh Tempo", "Kuantitas", "Status", "Sisa Tagihan", "Total", ""]
    : ["No Urut", "Nomor", "Pelanggan", "Tanggal", "Tgl. Jatuh Tempo", "Kuantitas", "Status", "Sisa Tagihan", "Total", ""];
  const rightColumns = new Set(["Kuantitas", "Sisa Tagihan", "Total"]);

  return (
    <div aria-label="Memuat" aria-busy="true">
      {!isPurchase && <SalesChannelLoading />}

      {/* Desktop: kartu putih seperti layar aslinya */}
      <section className="hidden space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:block">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-[25px] font-bold leading-tight text-slate-900">{title}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              prefetch={false}
              href="/laporan"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <BarChart3 className="h-4 w-4 text-slate-500" /> Laporan
            </Link>
            <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-[13px] font-medium text-slate-700">
              <BookOpen className="h-4 w-4 text-slate-500" /> Panduan
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            </span>
            <Link
              prefetch={false}
              href={createHref}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Plus className="h-3.5 w-3.5" /> Tambah
            </Link>
            <button
              type="button"
              disabled
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 opacity-80"
            >
              <Printer className="h-4 w-4 text-slate-500" /> Print
            </button>
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600">
              <MoreVertical className="h-4 w-4" />
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-[13px] font-medium text-slate-700">
              <Filter className="h-4 w-4" /> Filter
            </span>
            <span className="text-xs font-medium text-slate-500">{description}</span>
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-60">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                readOnly
                disabled
                placeholder={searchPlaceholder}
                className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1 text-xs">
              <input type="date" disabled aria-label="Tanggal mulai" className="bg-transparent outline-none" />
              <span className="text-slate-400">→</span>
              <input type="date" disabled aria-label="Tanggal selesai" className="bg-transparent outline-none" />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-slate-200">
          <div className="inline-flex overflow-hidden rounded-t-lg border border-b-0 border-slate-300">
            {statuses.map((status, index) => (
              <span
                key={status}
                className={`whitespace-nowrap border-r border-slate-200 px-3.5 py-2 text-xs last:border-r-0 ${
                  index === 0 ? "bg-blue-50 font-semibold text-blue-600" : "bg-white text-slate-700"
                }`}
              >
                {status}
              </span>
            ))}
          </div>
          <span className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-[13px] font-medium text-slate-700">
            <SlidersHorizontal className="h-4 w-4" /> Ubah Massal
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
              <tr>
                <th className="w-10 px-3 py-3">
                  <span className="block h-4 w-4 rounded border border-slate-300 bg-white" />
                </th>
                {columns.map((column) => (
                  <th
                    key={column}
                    className={`whitespace-nowrap px-3 py-2.5 ${rightColumns.has(column) ? "text-right" : ""}`}
                  >
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {Array.from({ length: 7 }, (_, row) => (
                <tr key={row}>
                  <td className="px-3 py-4">
                    <span className="block h-4 w-4 rounded border border-slate-200" />
                  </td>
                  {columns.map((column, cell) => (
                    <td key={column} className="px-3 py-4">
                      <Bar
                        className={
                          rightColumns.has(column)
                            ? "ml-auto w-20"
                            : cell === 0
                              ? "w-28"
                              : cell === 1
                                ? "w-36 max-w-full"
                                : cell === 4
                                  ? "w-24"
                                  : "w-24 max-w-full"
                        }
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Mobile: segmented (Pembelian), cari, tab status, kartu */}
      <section className="space-y-3 pb-20 lg:hidden">
        {isPurchase && (
          <div className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1">
            <span className="rounded-xl bg-white px-3 py-2 text-center text-sm font-bold text-blue-700 shadow-sm">
              Pembelian
            </span>
            <span className="rounded-xl px-3 py-2 text-center text-sm font-bold text-slate-500">Biaya</span>
          </div>
        )}
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            readOnly
            disabled
            placeholder={searchPlaceholder}
            className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm shadow-xs"
          />
        </div>
        <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
          {statuses.map((status, index) => (
            <span
              key={status}
              className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                index === 0 ? "bg-blue-600 text-white shadow-xs" : "border border-slate-200 bg-white text-slate-600"
              }`}
            >
              {status}
            </span>
          ))}
        </div>
        <div className="flex items-center justify-between px-1 text-xs text-slate-500">
          <Bar className="h-3 w-20" />
          <span className="flex items-center gap-1.5">
            Total: <Bar className="h-3 w-24" />
          </span>
        </div>
        <div className="space-y-2.5">
          {Array.from({ length: 5 }, (_, row) => (
            <div key={row} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-slate-200" />
                  <div className="space-y-2">
                    <Bar className="w-32 max-w-full" />
                    <Bar className="h-3 w-24 bg-slate-100" />
                  </div>
                </div>
                <Bar className="w-20" />
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
                <Bar className="h-3 w-24 bg-slate-100" />
                <Bar className="h-5 w-24 rounded-full" />
              </div>
            </div>
          ))}
        </div>
        <Link
          prefetch={false}
          href={createHref}
          aria-label={`Buat ${title} Baru`}
          className="fixed bottom-6 right-5 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-white shadow-xl shadow-blue-600/30"
        >
          <Plus className="h-6 w-6" />
        </Link>
      </section>
    </div>
  );
}
