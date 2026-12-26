"use client";

import Link from "next/link";
import { ArrowRight, BarChart3, Boxes, Calculator, Calendar, ChevronRight, Clock, Coins, QrCode, Receipt, ReceiptText, Wallet } from "lucide-react";
import { CashierDepositCard } from "@/components/CashDepositsPanel";

export interface CashierDashboardPayload {
  periodLabel: string;
  shift: {
    id: string;
    status: string;
    cashierName: string;
    cashAccountName: string;
    openedAt: string;
    openingCash: number;
    cashSales: number;
    otherCashMovement: number;
  } | null;
  totalBalance: number;
  cashBalance: number;
  qrisBalance: number;
  otherNonCashBalance: number;
  summary: {
    transactionCount: number;
    totalSales: number;
    averageTicket: number;
    tunaiCount: number;
    tunaiTotal: number;
    qrisCount: number;
    qrisTotal: number;
    otherCount: number;
    otherTotal: number;
  };
  recentTransactions: Array<{
    id: string;
    orderNo: string;
    channelId: string;
    paymentMethod: string;
    grandTotal: number;
    createdAt: string;
  }>;
}

function formatRp(amount: number) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(Math.round(amount));
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function CashierDashboardClient({
  data,
  userName,
}: {
  data: CashierDashboardPayload;
  userName: string;
}) {
  const { shift, summary, recentTransactions } = data;
  const summaryDate = shift ? shift.openedAt : new Date().toISOString();

  return (
    <div className="mx-auto max-w-4xl pb-4 lg:space-y-4">
      {/* Hero gradien biru seperti APK: nama kasir + status shift. */}
      <section className="flex items-center gap-3 bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] px-3 py-4 text-white lg:rounded-2xl lg:px-5">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[28px] font-extrabold leading-tight">{userName}</h1>
          <p className="text-[13px] text-blue-100">
            {shift ? `Shift dibuka • ${formatDateTime(shift.openedAt)}` : "Belum ada shift aktif"}
          </p>
        </div>
        {!shift && (
          <span className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-bold">
            Belum Ada Shift Aktif
          </span>
        )}
        <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 text-base font-bold">
          {userName.slice(0, 1).toUpperCase()}
          {shift && <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-[#1d4ed8] bg-emerald-400" />}
        </span>
      </section>

      <div className="space-y-3 px-3 pt-3 lg:px-0 lg:pt-0">
        {!shift && (
          <Link prefetch={false} href="/kasir" className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#2563eb] px-4 text-[15px] font-extrabold text-white active:scale-[0.99]">
            <Receipt size={18} />
            Buka Shift &amp; Kasir
            <ArrowRight size={18} />
          </Link>
        )}

        {/* Total Penerimaan Shift/Hari Ini, pecah Tunai | QRIS. */}
        <section className="rounded-2xl border border-blue-300/50 bg-[#1d4ed8] p-4 text-white">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[13px] font-semibold text-blue-100">{shift ? "Total Penerimaan Shift" : "Total Penerimaan Hari Ini"}</p>
              <p className="mt-1 text-[28px] font-extrabold leading-tight">{formatRp(summary.totalSales)}</p>
            </div>
            <Calculator size={52} className="shrink-0 text-blue-200" />
          </div>
          <div className="my-3 border-t border-white/25" />
          <div className="grid grid-cols-2">
            <div className="flex items-center gap-2.5">
              <Wallet size={20} />
              <div>
                <p className="text-xs text-blue-100">Tunai</p>
                <p className="text-[15px] font-extrabold">{formatRp(summary.tunaiTotal)}</p>
              </div>
            </div>
            <div className="flex items-center gap-2.5 border-l border-white/25 pl-4">
              <QrCode size={20} />
              <div>
                <p className="text-xs text-blue-100">QRIS</p>
                <p className="text-[15px] font-extrabold">{formatRp(summary.qrisTotal)}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Ringkasan Shift: 3 kartu mini + pill tanggal. */}
        <section className="rounded-2xl bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[15px] font-extrabold text-slate-900">
              <BarChart3 size={18} className="text-[#2563eb]" /> Ringkasan Shift
            </h2>
            <span className="flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
              <Calendar size={12} />
              {new Date(summaryDate).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" })}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="flex items-center gap-2 rounded-xl bg-blue-50 p-2.5">
              <ReceiptText size={18} className="shrink-0 text-[#2563eb]" />
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500">Transaksi</p>
                <p className="truncate text-sm font-extrabold text-slate-900">{summary.transactionCount}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 rounded-xl bg-violet-50 p-2.5">
              <Coins size={18} className="shrink-0 text-violet-600" />
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500">Rata-rata</p>
                <p className="truncate text-sm font-extrabold text-slate-900">{formatRp(summary.averageTicket)}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 rounded-xl bg-orange-50 p-2.5">
              <Wallet size={18} className="shrink-0 text-orange-600" />
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500">Modal Awal</p>
                <p className="truncate text-sm font-extrabold text-slate-900">{formatRp(shift?.openingCash ?? 0)}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Transaksi Terakhir */}
        <section className="rounded-2xl bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[15px] font-extrabold text-slate-900">
              <Clock size={18} className="text-[#2563eb]" /> Transaksi Terakhir
            </h2>
            <Link prefetch={false} href="/penjualan" className="text-[13px] font-bold text-[#2563eb]">Lihat Semua →</Link>
          </div>
          {recentTransactions.length === 0 ? (
            <div className="py-6 text-center">
              <p className="text-sm text-slate-500">Belum ada transaksi pada periode ini.</p>
              <Link prefetch={false} href="/kasir" className="mt-2 inline-block text-[13px] font-bold text-[#2563eb]">
                Mulai transaksi di Kasir POS →
              </Link>
            </div>
          ) : (
            <ul className="mt-1 divide-y divide-slate-100">
              {recentTransactions.map((tx) => (
                <li key={tx.id} className="flex items-center gap-3 py-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#2563eb]">
                    {tx.paymentMethod === "QRIS" ? <QrCode size={20} /> : tx.paymentMethod === "Tunai" ? <Wallet size={20} /> : <Receipt size={20} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-slate-900">{tx.orderNo}</p>
                    <p className="text-xs text-slate-500">Pembayaran {tx.paymentMethod}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-xs text-slate-500">{formatTime(tx.createdAt)}</p>
                    <p className="text-sm font-extrabold text-slate-900">{formatRp(tx.grandTotal)}</p>
                  </div>
                  <ChevronRight size={20} className="shrink-0 text-slate-400" />
                </li>
              ))}
            </ul>
          )}
        </section>

        <CashierDepositCard />

        <Link prefetch={false} href="/inventori" className="block rounded-2xl bg-white p-4 active:scale-[0.99]">
          <span className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-[15px] font-extrabold text-slate-900">
              <Boxes size={18} className="text-[#2563eb]" /> Inventori
            </span>
            <ChevronRight size={20} className="text-slate-400" />
          </span>
          <span className="mt-2.5 block text-[13px] text-slate-500">Stok &amp; pergerakan barang</span>
        </Link>
      </div>
    </div>
  );
}
