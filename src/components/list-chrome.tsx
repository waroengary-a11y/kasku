"use client";

// Chrome daftar desktop pola Kledo yang dipakai bersama Penjualan,
// Pembelian, Biaya: tombol Panduan (panel langkah nyata), menu
// titik-tiga (Export CSV data terfilter + Print), pil status pastel,
// keadaan kosong, pagination. Semua berfungsi dari data yang sudah
// dimuat — nol request tambahan.

import { useState, type ReactNode } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderSearch,
  MoreVertical,
  Printer,
} from "lucide-react";

export const kledoBtn =
  "inline-flex h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50";
export const kledoBtnPrimary =
  "inline-flex h-[38px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-[13px] font-semibold text-white hover:bg-blue-700";

export function PanduanButton({ title, steps }: { title: string; steps: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button type="button" className={kledoBtn} onClick={() => setOpen((v) => !v)}>
        <BookOpen className="h-4 w-4 text-slate-500" />
        Panduan
        <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-4 shadow-xl">
          <div className="text-sm font-bold text-slate-900">{title}</div>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-slate-600">
            {steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

export function OverflowMenu({
  onExportCsv,
  extra,
}: {
  onExportCsv: () => void;
  extra?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Menu lainnya"
        className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
        onClick={() => setOpen((v) => !v)}
      >
        <MoreVertical className="h-4 w-4" />
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl">
          <button
            type="button"
            className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] text-slate-700 hover:bg-slate-50"
            onClick={() => {
              setOpen(false);
              onExportCsv();
            }}
          >
            <Download className="h-4 w-4 text-slate-500" /> Export CSV
          </button>
          <button
            type="button"
            className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] text-slate-700 hover:bg-slate-50"
            onClick={() => {
              setOpen(false);
              window.print();
            }}
          >
            <Printer className="h-4 w-4 text-slate-500" /> Print
          </button>
          {extra}
        </div>
      )}
    </div>
  );
}

export function exportCsv(filename: string, header: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [header.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const STATUS_PILL: Record<string, { label: string; cls: string }> = {
  OPEN: { label: "Belum Dibayar", cls: "bg-rose-50 text-rose-600" },
  PARTIAL: { label: "Dibayar Sebagian", cls: "bg-amber-50 text-amber-700" },
  PAID: { label: "Lunas", cls: "bg-emerald-50 text-emerald-700" },
  VOID: { label: "Void", cls: "bg-slate-100 text-slate-500" },
  DRAFT: { label: "Draf", cls: "bg-slate-100 text-slate-600" },
  OVERDUE: { label: "Jatuh Tempo", cls: "bg-red-100 text-red-700" },
};

export function StatusPill({ status, overdue = false }: { status: string; overdue?: boolean }) {
  const m = overdue && (status === "OPEN" || status === "PARTIAL")
    ? STATUS_PILL.OVERDUE
    : STATUS_PILL[status] || { label: status, cls: "bg-slate-100 text-slate-600" };
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ${m.cls}`}>
      {m.label}
    </span>
  );
}

export function EmptyList({ label }: { label: string }) {
  return (
    <div className="flex flex-col items-center gap-2 py-12 text-slate-400">
      <FolderSearch className="h-12 w-12 text-slate-300" strokeWidth={1.25} />
      <div className="text-sm">{label}</div>
    </div>
  );
}

export function ListPagination({
  page,
  totalPages,
  total,
  perPage,
  onPage,
  onPerPage,
}: {
  page: number;
  totalPages: number;
  total: number;
  perPage: number;
  onPage: (p: number) => void;
  onPerPage: (n: number) => void;
}) {
  const pages = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
    (p) => p === 1 || p === totalPages || Math.abs(p - page) <= 2,
  );
  return (
    <div className="flex flex-wrap items-center justify-end gap-3 pt-1 text-xs text-slate-600">
      <span>Total {total} data</span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label="Halaman sebelumnya"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        {pages.map((p, i) => (
          <span key={p} className="flex items-center gap-1">
            {i > 0 && pages[i - 1] !== p - 1 && <span className="px-0.5 text-slate-400">…</span>}
            <button
              type="button"
              onClick={() => onPage(p)}
              className={`h-7 w-7 rounded border text-xs font-medium ${
                p === page
                  ? "border-blue-500 bg-blue-50 text-blue-600"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              {p}
            </button>
          </span>
        ))}
        <button
          type="button"
          aria-label="Halaman berikutnya"
          disabled={page >= totalPages}
          onClick={() => onPage(page + 1)}
          className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
      <select
        value={perPage}
        onChange={(e) => onPerPage(Number(e.target.value))}
        className="rounded border border-slate-300 px-2 py-1 text-xs"
        aria-label="Data per halaman"
      >
        <option value={15}>15 / halaman</option>
        <option value={30}>30 / halaman</option>
        <option value={50}>50 / halaman</option>
      </select>
    </div>
  );
}

export function jakartaToday(): string {
  return new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
}

export function isOverdue(dueDate: string | null | undefined, balanceDue: number, status: string): boolean {
  if (!dueDate || balanceDue <= 0) return false;
  if (status !== "OPEN" && status !== "PARTIAL") return false;
  return dueDate.slice(0, 10) < jakartaToday();
}
