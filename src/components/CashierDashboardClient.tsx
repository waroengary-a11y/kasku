"use client";

import Link from "next/link";
import { ArrowRight, Banknote, QrCode, ReceiptText, Wallet } from "lucide-react";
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

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      {/* Status Shift & Aksi Cepat */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold text-slate-900 sm:text-xl">Halo, {userName}</h1>
              {shift ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 border border-emerald-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  Shift Aktif
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700 border border-amber-200">
                  Belum Ada Shift Aktif
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm">
              {shift
                ? `Kas ${shift.cashAccountName} · Dibuka ${formatDateTime(shift.openedAt)}`
                : `Menampilkan ringkasan transaksi ${data.periodLabel.toLowerCase()}`}
            </p>
          </div>
          <Link prefetch={false}
            href="/kasir"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-blue-700 active:scale-[0.99]"
          >
            <Wallet size={18} />
            <span>{shift ? "Buka Kasir POS" : "Buka Shift & Kasir"}</span>
            <ArrowRight size={16} />
          </Link>
        </div>
      </section>

      {/* Kartu Saldo Kasir */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl bg-gradient-to-br from-blue-700 to-blue-800 p-4 text-white shadow-sm sm:p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-blue-100">Total Saldo</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15">
              <Wallet size={17} />
            </span>
          </div>
          <p className="mt-3 text-2xl font-extrabold tracking-tight">{formatRp(data.totalBalance)}</p>
          <p className="mt-1 text-xs text-blue-100">
            Tunai + QRIS{data.otherNonCashBalance > 0 ? " + Non-Tunai lainnya" : ""} ({data.periodLabel})
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Saldo Tunai</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <Banknote size={17} />
            </span>
          </div>
          <p className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900">{formatRp(data.cashBalance)}</p>
          <p className="mt-1 text-xs text-slate-500">
            {shift
              ? `Modal ${formatRp(shift.openingCash)} + Tunai ${formatRp(shift.cashSales)}${shift.otherCashMovement !== 0 ? ` + Mutasi ${formatRp(shift.otherCashMovement)}` : ""}`
              : `${summary.tunaiCount} transaksi tunai`}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Saldo QRIS</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-50 text-violet-600">
              <QrCode size={17} />
            </span>
          </div>
          <p className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900">{formatRp(data.qrisBalance)}</p>
          <p className="mt-1 text-xs text-slate-500">{summary.qrisCount} transaksi QRIS</p>
        </div>
      </section>

      {/* Setor ke Owner (kartu kecil, data dari /api/cash-deposits) */}
      <CashierDepositCard />

      {/* Ringkasan Transaksi */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2">
            <ReceiptText size={18} className="text-blue-600" />
            <h2 className="text-sm font-bold text-slate-900 sm:text-base">Ringkasan Transaksi</h2>
          </div>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
            {data.periodLabel}
          </span>
        </div>

        <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-100 bg-slate-50/60">
          <div className="p-3 text-center sm:p-4">
            <p className="text-[11px] font-medium text-slate-500 sm:text-xs">Jumlah</p>
            <p className="mt-0.5 text-base font-bold text-slate-900 sm:text-lg">{summary.transactionCount}</p>
          </div>
          <div className="p-3 text-center sm:p-4">
            <p className="text-[11px] font-medium text-slate-500 sm:text-xs">Total Penjualan</p>
            <p className="mt-0.5 text-base font-bold text-slate-900 sm:text-lg">{formatRp(summary.totalSales)}</p>
          </div>
          <div className="p-3 text-center sm:p-4">
            <p className="text-[11px] font-medium text-slate-500 sm:text-xs">Rata-rata</p>
            <p className="mt-0.5 text-base font-bold text-slate-900 sm:text-lg">{formatRp(summary.averageTicket)}</p>
          </div>
        </div>

        {(summary.tunaiCount > 0 || summary.qrisCount > 0 || summary.otherCount > 0) && (
          <div className="flex flex-wrap gap-2 border-b border-slate-100 px-4 py-3 sm:px-5">
            <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
              Tunai: {summary.tunaiCount}x ({formatRp(summary.tunaiTotal)})
            </span>
            <span className="rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700">
              QRIS: {summary.qrisCount}x ({formatRp(summary.qrisTotal)})
            </span>
            {summary.otherCount > 0 && (
              <span className="rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                Lainnya: {summary.otherCount}x ({formatRp(summary.otherTotal)})
              </span>
            )}
          </div>
        )}

        {recentTransactions.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-sm font-medium text-slate-500">Belum ada transaksi pada periode ini.</p>
            <Link prefetch={false}
              href="/kasir"
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:text-blue-700"
            >
              <span>Mulai transaksi di Kasir POS</span>
              <ArrowRight size={14} />
            </Link>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {recentTransactions.map((tx) => (
              <li key={tx.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">{tx.orderNo}</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                    <span>{formatTime(tx.createdAt)}</span>
                    <span>·</span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                      {tx.paymentMethod}
                    </span>
                    {tx.channelId !== "offline" && (
                      <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700 uppercase">
                        {tx.channelId}
                      </span>
                    )}
                  </div>
                </div>
                <span className="shrink-0 text-sm font-extrabold text-slate-900">
                  {formatRp(tx.grandTotal)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
