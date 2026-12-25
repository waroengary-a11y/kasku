"use client";

// Daftar dokumen alur Penjualan/Pembelian pola Kledo (Penawaran,
// Pemesanan, Pengiriman, Pesanan Pembelian, Pengiriman Pembelian):
// judul + Laporan/Panduan/+Tambah/Print/titik-tiga, Filter, pemilih
// tipe dokumen, Cari, rentang tanggal, tab status recon, tabel
// No Urut/Nomor/Kontak/Referensi/tanggal/status/Kuantitas/Total,
// pagination 15. Mobile kartu ringkas pola daftar Tagihan.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  BarChart3,
  ChevronRight,
  Eye,
  Filter,
  List,
  Pencil,
  Plus,
  Printer,
  Search,
} from "lucide-react";
import {
  EmptyList,
  ListPagination,
  OverflowMenu,
  PanduanButton,
  exportCsv,
  kledoBtn,
  kledoBtnPrimary,
} from "@/components/list-chrome";
import {
  FLOW_CONFIG,
  flowMatchesTab,
  flowStatusLabel,
  type FlowKind,
} from "@/lib/document-flow-core";
import type { FlowDoc } from "@/lib/document-flow-core";

const fmtNum = (v: number) => Math.round(v || 0).toLocaleString("id-ID");
const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("id-ID", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—";

const STATUS_CLS: Record<string, string> = {
  OPEN: "bg-blue-50 text-blue-700",
  SENT: "bg-sky-50 text-sky-700",
  SHIPPED: "bg-sky-50 text-sky-700",
  ACCEPTED: "bg-emerald-50 text-emerald-700",
  DONE: "bg-emerald-50 text-emerald-700",
  INVOICED: "bg-emerald-50 text-emerald-700",
  PARTIAL_DELIVERED: "bg-amber-50 text-amber-700",
  PARTIAL_RECEIVED: "bg-amber-50 text-amber-700",
  PARTIAL_INVOICED: "bg-amber-50 text-amber-700",
  REJECTED: "bg-rose-50 text-rose-600",
  EXPIRED: "bg-rose-50 text-rose-600",
  CLOSED: "bg-slate-100 text-slate-500",
  VOID: "bg-slate-100 text-slate-400",
};

export function FlowStatusPill({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ${
        STATUS_CLS[status] || "bg-slate-100 text-slate-600"
      }`}
    >
      {flowStatusLabel(status)}
    </span>
  );
}

// Pemilih tipe dokumen di daftar tiga menu (Penjualan/Pembelian/
// Biaya): pindah antar Tagihan dan dokumen alur modul yang sama.
export function DocTypePicker({ value }: { value: string }) {
  const router = useRouter();
  const options = [
    { value: "/penjualan", label: "Tagihan Penjualan" },
    { value: "/penjualan/penawaran", label: "Penawaran" },
    { value: "/penjualan/pemesanan", label: "Pemesanan" },
    { value: "/penjualan/pengiriman", label: "Pengiriman" },
    { value: "/pembelian", label: "Tagihan Pembelian" },
    { value: "/pembelian/pesanan", label: "Pesanan Pembelian" },
    { value: "/pembelian/pengiriman", label: "Pengiriman Pembelian" },
    { value: "/biaya", label: "Biaya" },
  ];
  return (
    <select
      aria-label="Tipe dokumen"
      value={value}
      onChange={(e) => router.push(e.target.value)}
      className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-medium text-slate-700"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function DocumentFlowClient({ kind, docs }: { kind: FlowKind; docs: FlowDoc[] }) {
  const cfg = FLOW_CONFIG[kind];
  const [tab, setTab] = useState("ALL");
  const [search, setSearch] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [contactFilter, setContactFilter] = useState("");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(15);
  const [rowMenuId, setRowMenuId] = useState<string | null>(null);

  const q = search.trim().toLowerCase();
  const filtered = docs.filter((d) => {
    if (!flowMatchesTab(kind, d.displayStatus, tab)) return false;
    if (contactFilter && d.contactId !== contactFilter) return false;
    if (
      q &&
      !d.docNo.toLowerCase().includes(q) &&
      !(d.reference || "").toLowerCase().includes(q) &&
      !(d.tag || "").toLowerCase().includes(q) &&
      !(d.contactName || "").toLowerCase().includes(q)
    ) {
      return false;
    }
    const date = d.transDate.slice(0, 10);
    if (startDate && date < startDate) return false;
    if (endDate && date > endDate) return false;
    return true;
  });

  const contactOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of docs) if (d.contactId) map.set(d.contactId, d.contactName || "-");
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [docs]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * perPage, safePage * perPage);
  const pageTotal = paged.reduce((s, d) => s + d.grandTotal, 0);
  const allTotal = filtered.reduce((s, d) => s + d.grandTotal, 0);

  // Kartu ringkasan pemesanan/pesanan pembelian (recon: nilai
  // pesanan/open/terkirim) dari data termuat, nol request tambahan.
  const summary =
    kind === "pemesanan" || kind === "pesanan-pembelian"
      ? [
          { label: `Nilai ${cfg.title}`, value: docs.reduce((s, d) => s + d.grandTotal, 0) },
          {
            label: "Open",
            value: docs.filter((d) => d.displayStatus === "OPEN").reduce((s, d) => s + d.grandTotal, 0),
          },
          {
            label: kind === "pemesanan" ? "Terkirim/Selesai" : "Diterima/Selesai",
            value: docs
              .filter((d) => ["PARTIAL_DELIVERED", "PARTIAL_RECEIVED", "DONE", "INVOICED"].includes(d.displayStatus))
              .reduce((s, d) => s + d.grandTotal, 0),
          },
        ]
      : null;

  return (
    <div className="space-y-4">
      {/* Mobile */}
      <div className="space-y-3 lg:hidden">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-bold text-slate-900">{cfg.title}</h1>
          <Link prefetch={false} href={`${cfg.basePath}/buat`} className={kledoBtnPrimary}>
            <Plus className="h-4 w-4" /> Tambah
          </Link>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {cfg.tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setTab(t.key);
                setPage(1);
              }}
              className={`whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium ${
                tab === t.key
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-slate-300 bg-white text-slate-700"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={`Cari nomor / ${cfg.contactLabel.toLowerCase()}...`}
            className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm"
          />
        </div>
        {paged.map((d) => (
          <Link
            prefetch={false}
            key={d.id}
            href={`${cfg.basePath}/${d.id}`}
            className="block rounded-2xl border border-slate-100 bg-white p-4 shadow-xs"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-bold text-slate-900">{d.contactName || "-"}</div>
                <div className="text-xs font-medium text-slate-400">{d.docNo}</div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <div className="text-right text-sm font-bold text-slate-900">{fmtNum(d.grandTotal)}</div>
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                  <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </div>
            <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs text-slate-400">
              <span>{fmtDate(d.transDate)}</span>
              <FlowStatusPill status={d.displayStatus} />
            </div>
          </Link>
        ))}
        {paged.length === 0 && (
          <div className="rounded-2xl border border-slate-100 bg-white p-8 text-center text-sm text-slate-400">
            Belum ada {cfg.title.toLowerCase()}.
          </div>
        )}
        {totalPages > 1 && (
          <ListPagination
            page={safePage}
            totalPages={totalPages}
            total={filtered.length}
            perPage={perPage}
            onPage={setPage}
            onPerPage={(n) => {
              setPerPage(n);
              setPage(1);
            }}
          />
        )}
      </div>

      {/* Desktop */}
      <div className="hidden space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:block">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-[25px] font-bold leading-tight text-slate-900">{cfg.title}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Link prefetch={false} href="/laporan" className={kledoBtn}>
              <BarChart3 className="h-4 w-4 text-slate-500" /> Laporan
            </Link>
            <PanduanButton title={`Panduan ${cfg.title}`} steps={cfg.panduan} />
            <Link prefetch={false} href={`${cfg.basePath}/buat`} className={kledoBtnPrimary}>
              <Plus className="h-4 w-4" /> Tambah
            </Link>
            <button type="button" onClick={() => window.print()} className={kledoBtn}>
              <Printer className="h-4 w-4 text-slate-500" /> Print
            </button>
            <OverflowMenu
              onExportCsv={() =>
                exportCsv(
                  `${kind}.csv`,
                  ["Nomor", cfg.contactLabel, "Tanggal", cfg.secondDate?.label ?? "", "Referensi", "Status", "Kuantitas", "Total"],
                  filtered.map((d) => [
                    d.docNo,
                    d.contactName || "",
                    d.transDate.slice(0, 10),
                    cfg.secondDate ? (d[cfg.secondDate.key] || "").slice(0, 10) : "",
                    d.reference || "",
                    flowStatusLabel(d.displayStatus),
                    d.totalQty,
                    Math.round(d.grandTotal),
                  ]),
                )
              }
            />
          </div>
        </div>

        {summary && (
          <div className="grid grid-cols-3 gap-3">
            {summary.map((s) => (
              <div key={s.label} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="text-xs font-medium text-slate-500">{s.label}</div>
                <div className="mt-0.5 text-lg font-bold text-slate-900">{fmtNum(s.value)}</div>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFilterOpen((v) => !v)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-[13px] font-medium ${
                filterOpen || contactFilter
                  ? "border-blue-500 bg-blue-50 text-blue-700"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Filter className="h-4 w-4" /> Filter
            </button>
            <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 text-slate-500">
              <List className="h-4 w-4" />
            </span>
            <DocTypePicker value={cfg.basePath} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-60">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari"
                className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1 text-xs">
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPage(1);
                }}
                className="outline-none"
              />
              <span className="text-slate-400">→</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPage(1);
                }}
                className="outline-none"
              />
            </div>
          </div>
        </div>

        {filterOpen && (
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <label className="text-xs font-semibold text-slate-600">
              {cfg.contactLabel}
              <select
                value={contactFilter}
                onChange={(e) => {
                  setContactFilter(e.target.value);
                  setPage(1);
                }}
                className="mt-1 block h-9 min-w-52 rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-normal text-slate-800"
              >
                <option value="">Semua {cfg.contactLabel.toLowerCase()}</option>
                {contactOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={kledoBtn}
              onClick={() => {
                setContactFilter("");
                setStartDate("");
                setEndDate("");
                setSearch("");
                setTab("ALL");
                setPage(1);
              }}
            >
              Reset Filter
            </button>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 border-b border-slate-200">
          <div className="inline-flex overflow-x-auto rounded-t-lg border border-b-0 border-slate-300">
            {cfg.tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setTab(t.key);
                  setPage(1);
                }}
                className={`whitespace-nowrap border-r border-slate-200 px-3.5 py-2 text-xs font-medium transition last:border-r-0 ${
                  tab === t.key
                    ? "bg-blue-50 font-semibold text-blue-600"
                    : "bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
                <th className="px-3 py-2.5">No Urut</th>
                <th className="px-3 py-2.5">Nomor</th>
                <th className="px-3 py-2.5">{cfg.contactLabel}</th>
                <th className="px-3 py-2.5">Referensi</th>
                <th className="px-3 py-2.5">Tanggal</th>
                {cfg.secondDate && <th className="px-3 py-2.5">{cfg.secondDate.label}</th>}
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Kuantitas</th>
                <th className="px-3 py-2.5 text-right">Total</th>
                <th className="px-3 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paged.map((d, i) => (
                <tr key={d.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2.5 text-slate-500">{(safePage - 1) * perPage + i + 1}</td>
                  <td className="px-3 py-2.5">
                    <Link
                      prefetch={false}
                      href={`${cfg.basePath}/${d.id}`}
                      className="font-semibold text-blue-600 hover:underline"
                    >
                      {d.docNo}
                    </Link>
                  </td>
                  <td className="px-3 py-2.5 text-slate-800">{d.contactName || "-"}</td>
                  <td className="px-3 py-2.5 text-slate-600">{d.reference || "—"}</td>
                  <td className="px-3 py-2.5 text-slate-600">{fmtDate(d.transDate)}</td>
                  {cfg.secondDate && (
                    <td className="px-3 py-2.5 text-slate-600">{fmtDate(d[cfg.secondDate.key])}</td>
                  )}
                  <td className="px-3 py-2.5">
                    <FlowStatusPill status={d.displayStatus} />
                  </td>
                  <td className="px-3 py-2.5 text-right text-slate-700">{d.totalQty}</td>
                  <td className="px-3 py-2.5 text-right font-medium text-slate-900">
                    {fmtNum(d.grandTotal)}
                  </td>
                  <td className="relative px-3 py-2.5 text-right">
                    <button
                      type="button"
                      aria-label="Aksi baris"
                      onClick={() => setRowMenuId(rowMenuId === d.id ? null : d.id)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
                    >
                      <ChevronRight className="h-4 w-4 rotate-90" />
                    </button>
                    {rowMenuId === d.id && (
                      <div className="absolute right-3 z-30 mt-1 w-40 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-left shadow-xl">
                        <Link
                          prefetch={false}
                          href={`${cfg.basePath}/${d.id}`}
                          className="flex items-center gap-2 px-4 py-2 text-[13px] text-slate-700 hover:bg-slate-50"
                        >
                          <Eye className="h-4 w-4 text-slate-500" /> Lihat
                        </Link>
                        {d.displayStatus !== "VOID" && (
                          <Link
                            prefetch={false}
                            href={`${cfg.basePath}/${d.id}/edit`}
                            className="flex items-center gap-2 px-4 py-2 text-[13px] text-slate-700 hover:bg-slate-50"
                          >
                            <Pencil className="h-4 w-4 text-slate-500" /> Edit
                          </Link>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            {paged.length > 0 && (
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-800">
                  <td className="px-3 py-2.5" colSpan={cfg.secondDate ? 8 : 7}>
                    Total halaman ini · Semua hasil filter {fmtNum(allTotal)}
                  </td>
                  <td className="px-3 py-2.5 text-right">{fmtNum(pageTotal)}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
          {paged.length === 0 && <EmptyList label={`Belum ada ${cfg.title.toLowerCase()} di sini.`} />}
        </div>

        <ListPagination
          page={safePage}
          totalPages={totalPages}
          total={filtered.length}
          perPage={perPage}
          onPage={setPage}
          onPerPage={(n) => {
            setPerPage(n);
            setPage(1);
          }}
        />
      </div>
    </div>
  );
}
