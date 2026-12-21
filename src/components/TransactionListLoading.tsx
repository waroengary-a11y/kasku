import Link from "next/link";
import { BarChart3, Plus, Printer, Search } from "lucide-react";

type TransactionKind = "sales" | "purchases";

const statuses = ["Semua", "Belum Dibayar", "Dibayar Sebagian", "Lunas", "Void"];

export function TransactionListLoading({ kind }: { kind: TransactionKind }) {
  const isPurchase = kind === "purchases";
  const title = isPurchase ? "Tagihan Pembelian" : "Tagihan";
  const description = isPurchase ? "Daftar Tagihan Pembelian" : "Daftar Tagihan Penjualan";
  const createHref = isPurchase ? "/pembelian/buat" : "/penjualan/buat";
  const searchPlaceholder = isPurchase ? "Cari nomor / supplier..." : "Cari nomor / pelanggan...";
  const columns = isPurchase
    ? ["Nomor", "Supplier", "Tanggal", "Tgl. Jatuh Tempo", "Status", "Sisa Tagihan", "Total"]
    : ["Nomor", "Pelanggan", "Tanggal", "Tgl. Jatuh Tempo", "Status", "Sisa Tagihan", "Total"];

  return (
    <>
      <section className="hidden lg:block rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
          <div className="flex items-center gap-2">
            <Link prefetch={false} href="/laporan" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700">
              <BarChart3 className="h-3.5 w-3.5" /> Laporan
            </Link>
            <Link prefetch={false} href={createHref} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white">
              <Plus className="h-3.5 w-3.5" /> Tambah
            </Link>
            <button type="button" disabled className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 opacity-80">
              <Printer className="h-3.5 w-3.5" /> Print
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-medium text-slate-500">{description}</span>
          <div className="flex items-center gap-2">
            <div className="relative w-60">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input readOnly placeholder={searchPlaceholder} className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs" />
            </div>
            <div className="flex h-8 items-center gap-2 rounded-lg border border-slate-300 px-3 text-xs text-slate-500">
              <span>dd/mm/yyyy</span><span>→</span><span>dd/mm/yyyy</span>
            </div>
          </div>
        </div>

        <div className="flex items-center border-b border-slate-200">
          {statuses.map((status, index) => (
            <span key={status} className={`border border-b-0 px-3.5 py-2 text-xs ${index === 0 ? "border-blue-300 bg-blue-50 font-semibold text-blue-600" : "border-slate-200 text-slate-700"}`}>
              {status}
            </span>
          ))}
        </div>

        <div className="overflow-x-auto rounded-t-lg">
          <table className="w-full text-sm">
            <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
              <tr>
                <th className="w-10 px-3 py-3"><span className="block h-4 w-4 rounded border border-slate-300" /></th>
                {columns.map((column) => <th key={column} className="whitespace-nowrap px-3 py-3">{column}</th>)}
              </tr>
            </thead>
            <tbody className="animate-pulse divide-y divide-slate-100">
              {Array.from({ length: 6 }, (_, row) => (
                <tr key={row}>
                  {columns.map((column, cell) => (
                    <td key={column} className="px-3 py-5">
                      <span className={`block h-4 rounded bg-slate-200 ${cell === 0 ? "w-24" : cell === columns.length - 1 ? "ml-auto w-20" : "w-28 max-w-full"}`} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="lg:hidden space-y-3 pb-20">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input readOnly placeholder={searchPlaceholder} className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm shadow-xs" />
        </div>
        <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
          {statuses.map((status, index) => (
            <span key={status} className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold ${index === 0 ? "bg-blue-600 text-white" : "border border-slate-200 bg-white text-slate-600"}`}>
              {status}
            </span>
          ))}
        </div>
        <div className="flex items-center justify-between px-1 text-xs text-slate-500">
          <span className="h-3 w-20 animate-pulse rounded bg-slate-200" />
          <span className="h-3 w-32 animate-pulse rounded bg-slate-200" />
        </div>
        <div className="space-y-2.5">
          {Array.from({ length: 5 }, (_, row) => (
            <div key={row} className="animate-pulse rounded-2xl border border-slate-100 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="h-10 w-10 shrink-0 rounded-xl bg-slate-200" />
                  <div className="space-y-2">
                    <span className="block h-4 w-32 rounded bg-slate-200" />
                    <span className="block h-3 w-24 rounded bg-slate-100" />
                  </div>
                </div>
                <span className="h-4 w-20 rounded bg-slate-200" />
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
                <span className="h-3 w-24 rounded bg-slate-100" />
                <span className="h-5 w-24 rounded-full bg-slate-200" />
              </div>
            </div>
          ))}
        </div>
        <Link prefetch={false} href={createHref} aria-label={`Buat ${title} Baru`} className="fixed bottom-6 right-5 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-white shadow-xl shadow-blue-600/30">
          <Plus className="h-6 w-6" />
        </Link>
      </section>
    </>
  );
}
