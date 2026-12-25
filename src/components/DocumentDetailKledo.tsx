"use client";

// Potongan bersama halaman Detail Tagihan pola referensi screenshot
// user 2026-12-25 (Detil Tagihan): judul besar, kartu status + tombol,
// meta dua kolom, tabel item header abu sangat muda + ikon sort,
// ringkasan kanan dengan baris pembayaran biru, kartu Transaksi.
// Dipakai Penjualan/Pembelian/Biaya; label disesuaikan per modul.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronsUpDown,
  FilePlus2,
  MessageCircle,
  Printer,
} from "lucide-react";
import {
  formatDDMMYYYY,
  kirimTagihanWaUrl,
  paymentSummaryLines,
  type DetailPaymentLike,
} from "@/lib/document-detail-core";

export const numFmt = (v: number) =>
  Math.round(Number(v) || 0).toLocaleString("id-ID");

export const detailBtnCls =
  "inline-flex h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50";

export const STATUS_LABELS: Record<string, string> = {
  OPEN: "Belum Lunas",
  PARTIAL: "Dibayar Sebagian",
  PAID: "Lunas",
  VOID: "Dibatalkan",
};

export const STATUS_COLORS: Record<string, string> = {
  OPEN: "text-blue-600",
  PARTIAL: "text-orange-600",
  PAID: "text-green-600",
  VOID: "text-red-600",
};

export function DetailTitle({ title }: { title: string }) {
  return (
    <h1 className="text-[32px] font-bold leading-tight tracking-tight text-slate-900">
      {title}
    </h1>
  );
}

export function DetailCard({
  status,
  actions,
  children,
}: {
  status: string;
  actions: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-[10px] border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5 sm:px-6">
        <span
          className={`text-[15px] font-medium ${STATUS_COLORS[status] || "text-slate-600"}`}
        >
          {STATUS_LABELS[status] || status}
        </span>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </div>
      <div className="space-y-7 px-4 py-6 sm:px-6">{children}</div>
    </div>
  );
}

export function MetaGrid({
  entries,
}: {
  entries: Array<[string, React.ReactNode]>;
}) {
  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-5 sm:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      {entries.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <div className="text-[13px] text-slate-700">{label}</div>
          <div className="mt-1 break-words text-[15px] font-semibold text-slate-900">
            {value}
          </div>
        </div>
      ))}
    </div>
  );
}

export function SortTh({
  children,
  right,
  className = "",
}: {
  children: React.ReactNode;
  right?: boolean;
  className?: string;
}) {
  return (
    <th
      className={`px-4 py-3 text-[13px] font-semibold text-slate-800 ${right ? "text-right" : "text-left"} ${className}`}
    >
      <span className={`inline-flex items-center gap-1 ${right ? "flex-row-reverse" : ""}`}>
        {children}
        <ChevronsUpDown className="h-3 w-3 text-slate-400" />
      </span>
    </th>
  );
}

export interface DetailItemRow {
  id: string;
  productLabel: string;
  productHref?: string;
  description: string;
  qty: number;
  unit: string;
  discountPct: number;
  unitPrice: number;
  taxRate: number;
  lineTotal: number;
}

export function ItemsTable({
  rows,
  priceLabel = "Harga",
  totalQty,
}: {
  rows: DetailItemRow[];
  priceLabel?: string;
  totalQty: number;
}) {
  return (
    <>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full text-sm">
          <thead className="bg-[#fafafa]">
            <tr className="border-b border-slate-100">
              <SortTh className="w-[20%]">Produk</SortTh>
              <SortTh className="w-[22%]">Deskripsi</SortTh>
              <SortTh right className="w-[10%]">Kuantitas</SortTh>
              <th className="w-[9%] px-4 py-3 text-left text-[13px] font-semibold text-slate-800">
                Satuan
              </th>
              <th className="w-[9%] px-4 py-3 text-right text-[13px] font-semibold text-slate-800">
                Discount
              </th>
              <SortTh right className="w-[11%]">{priceLabel}</SortTh>
              <th className="w-[8%] px-4 py-3 text-left text-[13px] font-semibold text-slate-800">
                Pajak
              </th>
              <SortTh right className="w-[11%]">Jumlah</SortTh>
            </tr>
          </thead>
          <tbody>
            {rows.map((it) => (
              <tr key={it.id} className="border-b border-slate-100">
                <td className="px-4 py-3.5">
                  {it.productHref ? (
                    <Link
                      prefetch={false}
                      href={it.productHref}
                      className="font-medium text-blue-600 hover:underline"
                    >
                      {it.productLabel}
                    </Link>
                  ) : (
                    <span className="font-medium text-blue-600">{it.productLabel}</span>
                  )}
                </td>
                <td className="px-4 py-3.5 text-slate-800">{it.description}</td>
                <td className="px-4 py-3.5 text-right text-slate-800">{it.qty}</td>
                <td className="px-4 py-3.5 capitalize text-slate-800">{it.unit}</td>
                <td className="px-4 py-3.5 text-right text-slate-800">
                  {it.discountPct ? `${it.discountPct}%` : "0%"}
                </td>
                <td className="px-4 py-3.5 text-right text-slate-800">
                  {numFmt(it.unitPrice)}
                </td>
                <td className="px-4 py-3.5 text-slate-800">
                  {it.taxRate > 0 ? `${it.taxRate}%` : ""}
                </td>
                <td className="px-4 py-3.5 text-right text-slate-900">
                  {numFmt(it.lineTotal)}
                </td>
              </tr>
            ))}
            <tr className="border-b border-slate-100">
              <td colSpan={2} className="px-4 py-3.5 text-right text-sm font-semibold text-slate-900">
                Total Kuantitas
              </td>
              <td className="px-4 py-3.5 text-right text-sm font-bold text-slate-900">
                {totalQty}
              </td>
              <td colSpan={5} />
            </tr>
          </tbody>
        </table>
      </div>

      {/* Versi HP: satu kolom, urutan isi sama dengan tabel desktop. */}
      <div className="divide-y divide-slate-100 sm:hidden">
        {rows.map((it) => (
          <div key={it.id} className="py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-blue-600">{it.productLabel}</div>
                {it.description && it.description !== it.productLabel ? (
                  <div className="text-[13px] text-slate-600">{it.description}</div>
                ) : null}
              </div>
              <div className="whitespace-nowrap text-sm font-semibold text-slate-900">
                {numFmt(it.lineTotal)}
              </div>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {it.qty} {it.unit} × {numFmt(it.unitPrice)}
              {it.discountPct ? ` · Discount ${it.discountPct}%` : ""}
              {it.taxRate > 0 ? ` · Pajak ${it.taxRate}%` : ""}
            </div>
          </div>
        ))}
        <div className="flex justify-between py-3 text-sm font-semibold text-slate-900">
          <span>Total Kuantitas</span>
          <span>{totalQty}</span>
        </div>
      </div>
    </>
  );
}

export function SummaryBlock({
  subtotal,
  extraRows = [],
  totalLabel = "Total",
  grandTotal,
  payments,
  accountNameById,
  balanceLabel = "Sisa Tagihan",
  balanceDue,
  notes,
}: {
  subtotal?: number | null;
  extraRows?: Array<{ label: string; amount: number; negative?: boolean }>;
  totalLabel?: string;
  grandTotal: number;
  payments: DetailPaymentLike[];
  accountNameById: Map<string, string>;
  balanceLabel?: string;
  balanceDue: number;
  notes?: string | null;
}) {
  const lines = paymentSummaryLines(payments, accountNameById);
  const rowCls =
    "flex items-baseline justify-between gap-6 border-b border-slate-100 py-2.5";
  return (
    <div className="flex justify-end">
      <div className="w-full sm:w-[52%]">
        {subtotal != null && (
          <div className={rowCls}>
            <span className="text-sm font-semibold text-slate-900">Sub Total</span>
            <span className="text-sm font-semibold text-slate-900">{numFmt(subtotal)}</span>
          </div>
        )}
        {extraRows.map((r) => (
          <div key={r.label} className={rowCls}>
            <span className="text-sm font-semibold text-slate-900">{r.label}</span>
            <span className="text-sm font-semibold text-slate-900">
              {r.negative ? `- ${numFmt(r.amount)}` : numFmt(r.amount)}
            </span>
          </div>
        ))}
        <div className={rowCls}>
          <span className="text-[15px] font-bold text-slate-900">{totalLabel}</span>
          <span className="text-[15px] font-bold text-slate-900">{numFmt(grandTotal)}</span>
        </div>
        {lines.map((l) => (
          <div key={l.paymentNo} className={rowCls}>
            <span className="text-sm font-semibold text-blue-600">{l.label}</span>
            <span className="text-sm font-semibold text-blue-600">{numFmt(l.amount)}</span>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-6 border-b border-slate-100 py-3">
          <span className="text-xl font-bold text-slate-900">{balanceLabel}</span>
          <span className="text-xl font-bold text-slate-900">{numFmt(balanceDue)}</span>
        </div>
        {notes ? (
          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-600">
            <span className="mb-0.5 block font-semibold text-slate-700">
              Catatan / Rincian Channel:
            </span>
            {notes}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export interface TransaksiPayment {
  id: string;
  allocatedAmount: number;
  payment: {
    id: string;
    paymentNo: string;
    paymentDate: string;
    amount: number;
    method: string;
    cashAccountId?: string | null;
    reference?: string | null;
    tag?: string | null;
    deductionAmount?: number;
    attachmentName?: string | null;
  };
}

export function TransaksiCard({
  payments,
  transactionLabel,
  emptyText,
}: {
  payments: TransaksiPayment[];
  transactionLabel: string;
  emptyText: string;
}) {
  return (
    <div className="overflow-hidden rounded-[10px] border border-slate-200 bg-white">
      <h2 className="border-b border-slate-100 px-4 py-4 text-[15px] font-bold text-slate-900 sm:px-6">
        Transaksi
      </h2>
      <div className="px-4 py-5 sm:px-6">
        {payments.length === 0 ? (
          <p className="text-sm text-slate-500">{emptyText}</p>
        ) : (
          <>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full text-sm">
                <thead className="bg-[#fafafa]">
                  <tr className="border-b border-slate-100">
                    <SortTh className="w-[20%]">Tanggal</SortTh>
                    <SortTh className="w-[30%]">Transaksi</SortTh>
                    <SortTh className="w-[16%]">Nomor</SortTh>
                    <th className="w-[12%] px-4 py-3 text-left text-[13px] font-semibold text-slate-800">
                      Tag
                    </th>
                    <th className="w-[12%] px-4 py-3 text-left text-[13px] font-semibold text-slate-800">
                      Referensi
                    </th>
                    <SortTh right className="w-[10%]">Jumlah</SortTh>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id} className="border-b border-slate-100">
                      <td className="px-4 py-3.5 text-slate-800">
                        {formatDDMMYYYY(p.payment.paymentDate)}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="font-medium text-blue-600">{transactionLabel}</span>
                        {p.payment.deductionAmount ? (
                          <span className="block text-xs text-slate-500">
                            Pemotongan {numFmt(p.payment.deductionAmount)}
                          </span>
                        ) : null}
                        {p.payment.attachmentName ? (
                          <a
                            href={`/api/payments/${p.payment.id}/attachment`}
                            className="block text-xs font-medium text-blue-600 hover:underline"
                          >
                            {p.payment.attachmentName}
                          </a>
                        ) : null}
                      </td>
                      <td className="px-4 py-3.5 font-medium text-blue-600">
                        {p.payment.paymentNo}
                      </td>
                      <td className="px-4 py-3.5 text-slate-800">{p.payment.tag || ""}</td>
                      <td className="px-4 py-3.5 text-slate-800">
                        {p.payment.reference || ""}
                      </td>
                      <td className="px-4 py-3.5 text-right text-slate-900">
                        {numFmt(p.allocatedAmount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="divide-y divide-slate-100 sm:hidden">
              {payments.map((p) => (
                <div key={p.id} className="py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-blue-600">
                        {transactionLabel}
                      </div>
                      <div className="text-xs text-slate-500">
                        {formatDDMMYYYY(p.payment.paymentDate)} ·{" "}
                        <span className="font-medium text-blue-600">
                          {p.payment.paymentNo}
                        </span>
                        {p.payment.tag ? ` · Tag: ${p.payment.tag}` : ""}
                        {p.payment.reference ? ` · Ref: ${p.payment.reference}` : ""}
                      </div>
                    </div>
                    <div className="whitespace-nowrap text-sm font-semibold text-slate-900">
                      {numFmt(p.allocatedAmount)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export interface BuatBiayaPrefill {
  contactId: string | null;
  reference: string;
  tag: string;
  items: Array<{ description: string; amount: number }>;
}

export const BUAT_BIAYA_KEY = "kasku-buat-biaya-prefill";

// Buat Biaya dari tagihan: form Biaya terbuka terisi kontak, referensi
// nomor dokumen, dan baris item; akun biaya dipilih pengguna di form.
export function BuatBiayaButton({ prefill }: { prefill: BuatBiayaPrefill }) {
  const router = useRouter();
  return (
    <button
      type="button"
      className={detailBtnCls}
      onClick={() => {
        try {
          sessionStorage.setItem(BUAT_BIAYA_KEY, JSON.stringify(prefill));
        } catch {
          // sessionStorage penuh/diblokir: form tetap terbuka kosong.
        }
        router.push("/biaya/buat");
      }}
    >
      <FilePlus2 className="h-4 w-4" />
      Buat Biaya
    </button>
  );
}

export function PrintDropdown({ docNo }: { docNo: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  async function copyNo() {
    try {
      await navigator.clipboard.writeText(docNo);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt("Salin nomor dokumen:", docNo);
    }
    setOpen(false);
  }

  const itemCls =
    "flex w-full items-center gap-2.5 px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-50";
  return (
    <div ref={wrapRef} className="relative">
      <button type="button" className={detailBtnCls} onClick={() => setOpen(!open)}>
        <Printer className="h-4 w-4" />
        Print
        <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-1.5 w-[220px] overflow-hidden rounded-xl border border-slate-200 bg-white py-1.5 shadow-lg">
          <button
            type="button"
            className={itemCls}
            onClick={() => {
              setOpen(false);
              window.print();
            }}
          >
            <Printer className="h-4 w-4 text-slate-400" /> Print dokumen
          </button>
          <button type="button" className={itemCls} onClick={copyNo}>
            {copied ? "Nomor tersalin" : "Salin nomor dokumen"}
          </button>
        </div>
      )}
    </div>
  );
}

export function KirimTagihanButton({
  label = "Kirim Tagihan",
  phone,
  docNo,
  contactName,
  grandTotal,
  balanceDue,
  dueDate,
}: {
  label?: string;
  phone?: string | null;
  docNo: string;
  contactName?: string | null;
  grandTotal: number;
  balanceDue: number;
  dueDate?: string | null;
}) {
  return (
    <a
      href={kirimTagihanWaUrl({
        phone,
        docNo,
        contactName,
        grandTotal,
        balanceDue,
        dueDate,
        pageUrl: typeof window !== "undefined" ? window.location.href : "",
      })}
      target="_blank"
      rel="noreferrer"
      className="inline-flex h-[38px] items-center gap-1.5 rounded-lg bg-[#6fbf8f] px-3.5 text-sm font-medium text-white hover:bg-[#5da87c]"
    >
      <MessageCircle className="h-4 w-4" />
      {label}
    </a>
  );
}
