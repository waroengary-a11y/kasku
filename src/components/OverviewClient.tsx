"use client";

// Overview Penjualan/Pembelian pola Kledo: Panduan + Print,
// pemilih Hari/Bulan/Tahun (Pembelian Bulan/Tahun), Update manual
// (tanpa polling), 4 KPI dengan persen perubahan koma, grafik
// batang Tagihan & Pembayaran, rasio lunas, tabel produk/kontak
// teratas, alur belum selesai. Ganti periode murni dari data
// bootstrap yang sudah dimuat — nol request tambahan.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ChevronRight, Printer, RefreshCw } from "lucide-react";
import { PanduanButton, kledoBtn } from "@/components/list-chrome";
import {
  donutSegments,
  formatPercentId,
  percentChange,
  type OverviewData,
  type OverviewPeriod,
} from "@/lib/overview-core";

const money = (v: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(v);

export function OverviewClient({ data }: { data: OverviewData }) {
  const router = useRouter();
  const sales = data.kind === "sales";
  const [period, setPeriod] = useState<OverviewPeriod>("month");
  const [updating, setUpdating] = useState(false);
  const current = data.periods[period];
  const kpi = current.kpi;
  const periodOptions: { key: OverviewPeriod; label: string }[] = sales
    ? [
        { key: "day", label: "Hari" },
        { key: "month", label: "Bulan" },
        { key: "year", label: "Tahun" },
      ]
    : [
        { key: "month", label: "Bulan" },
        { key: "year", label: "Tahun" },
      ];
  const maxBucket = Math.max(1, ...current.buckets.map((b) => Math.max(b.total, b.payments)));

  const cards = [
    {
      label: sales ? "Penjualan" : "Pembelian",
      value: kpi.total,
      sub: `${kpi.totalCount} tagihan · ${formatPercentId(percentChange(kpi.total, kpi.totalPrev))} dari periode lalu`,
      accent: "border-l-blue-500",
    },
    {
      label: sales ? "Pembayaran Diterima" : "Pembayaran Terkirim",
      value: kpi.payments,
      sub: `${kpi.paymentsCount} pembayaran · ${formatPercentId(percentChange(kpi.payments, kpi.paymentsPrev))} dari periode lalu`,
      accent: "border-l-emerald-500",
    },
    {
      label: "Menunggu Pembayaran",
      value: kpi.unpaid,
      sub: `${kpi.unpaidCount} tagihan belum lunas`,
      accent: "border-l-amber-500",
    },
    {
      label: "Jatuh Tempo",
      value: kpi.overdue,
      sub: `${kpi.overdueCount} tagihan melewati jatuh tempo`,
      accent: "border-l-rose-500",
    },
  ];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-[32px] font-bold leading-tight text-slate-900">
            Overview {sales ? "Penjualan" : "Pembelian"}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex overflow-hidden rounded-lg border border-slate-300">
              {periodOptions.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setPeriod(option.key)}
                  className={`px-4 py-2 text-[13px] font-medium ${
                    period === option.key
                      ? "bg-blue-600 font-semibold text-white"
                      : "bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={updating}
              onClick={() => {
                setUpdating(true);
                router.refresh();
                setTimeout(() => setUpdating(false), 1200);
              }}
              className={kledoBtn}
            >
              <RefreshCw className={`h-4 w-4 text-slate-500 ${updating ? "animate-spin" : ""}`} />
              Update
            </button>
            <PanduanButton
              title={`Panduan Overview ${sales ? "Penjualan" : "Pembelian"}`}
              steps={[
                "Pilih Hari, Bulan, atau Tahun untuk mengganti periode ringkasan.",
                "Kartu atas menampilkan total tagihan, pembayaran, menunggu pembayaran, dan jatuh tempo.",
                "Grafik membandingkan tagihan dan pembayaran per waktu; rasio lunas menunjukkan pembayaran terhadap tagihan periode ini.",
                "Klik Update untuk memuat ulang data terbaru secara manual.",
              ]}
            />
            <button type="button" onClick={() => window.print()} className={kledoBtn}>
              <Printer className="h-4 w-4 text-slate-500" />
              Print
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {cards.map((card) => (
            <div key={card.label} className={`rounded-xl border border-slate-200 border-l-4 ${card.accent} p-4`}>
              <div className="text-xs font-semibold text-slate-500">{card.label}</div>
              <div className="mt-1 text-xl font-bold text-slate-900">{money(card.value)}</div>
              <div className="mt-1 text-xs text-slate-500">{card.sub}</div>
            </div>
          ))}
        </div>

        {/* Chevron alur tagihan inti */}
        <div className="mt-5 flex flex-col gap-1.5 sm:flex-row sm:gap-0">
          {(data.flow || []).map((step, idx) => (
            <Link
              key={step.label}
              prefetch={false}
              href={step.href}
              className={`flex-1 px-5 py-3 text-white transition hover:brightness-110 ${
                idx === 0
                  ? "bg-blue-600 sm:[clip-path:polygon(0_0,calc(100%-14px)_0,100%_50%,calc(100%-14px)_100%,0_100%)]"
                  : idx === (data.flow || []).length - 1
                    ? "bg-emerald-600 sm:[clip-path:polygon(0_0,100%_0,100%_100%,0_100%,14px_50%)]"
                    : "bg-slate-500 sm:[clip-path:polygon(0_0,calc(100%-14px)_0,100%_50%,calc(100%-14px)_100%,0_100%,14px_50%)]"
              } rounded-lg sm:rounded-none`}
            >
              <span className="block text-xs font-semibold uppercase tracking-wide opacity-90">
                {step.label}
              </span>
              <span className="block text-base font-bold">
                {step.count} tagihan · {money(step.total)}
              </span>
            </Link>
          ))}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 xl:grid-cols-3">
          <div className="rounded-xl border border-slate-200 p-4 xl:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                {sales ? "Tagihan & Pembayaran" : "Tagihan & Pembayaran"}
              </h2>
              <div className="flex items-center gap-4 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-blue-600" /> Tagihan
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Pembayaran
                </span>
              </div>
            </div>
            <div className="mt-4 flex h-48 items-end gap-1 overflow-x-auto pb-1">
              {current.buckets.map((bucket) => (
                <div key={bucket.label} className="flex min-w-7 flex-1 flex-col items-center gap-1">
                  <div className="flex h-40 items-end gap-0.5">
                    <div
                      className="w-2.5 rounded-t bg-blue-600"
                      style={{ height: `${Math.max(2, (bucket.total / maxBucket) * 160)}px` }}
                      title={`${bucket.label}: ${money(bucket.total)}`}
                    />
                    <div
                      className="w-2.5 rounded-t bg-emerald-500"
                      style={{ height: `${Math.max(2, (bucket.payments / maxBucket) * 160)}px` }}
                      title={`${bucket.label}: ${money(bucket.payments)}`}
                    />
                  </div>
                  <span className="text-[10px] text-slate-400">{bucket.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-4">
            <h2 className="text-sm font-bold text-slate-900">Rasio Lunas</h2>
            <div className="mt-4 flex items-center justify-center">
              <div
                className="flex h-36 w-36 items-center justify-center rounded-full"
                style={{
                  background: `conic-gradient(#2563eb ${kpi.paidRatio * 3.6}deg, #e2e8f0 0deg)`,
                }}
              >
                <div className="flex h-28 w-28 flex-col items-center justify-center rounded-full bg-white">
                  <span className="text-2xl font-bold text-slate-900">
                    {kpi.paidRatio.toFixed(1).replace(".", ",")}%
                  </span>
                  <span className="text-[11px] text-slate-500">pembayaran / tagihan</span>
                </div>
              </div>
            </div>
            <div className="mt-4 space-y-2 text-[13px]">
              <div className="flex justify-between">
                <span className="text-slate-500">Tagihan periode ini</span>
                <span className="font-semibold text-slate-900">{money(kpi.total)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Pembayaran periode ini</span>
                <span className="font-semibold text-slate-900">{money(kpi.payments)}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="rounded-xl border border-slate-200 p-4">
            <h2 className="text-sm font-bold text-slate-900">
              {sales ? "Produk Teratas" : "Total Pembelian per Produk"}
            </h2>
            {current.topProducts.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">Belum ada data periode ini.</p>
            ) : (
              <table className="mt-3 w-full text-sm">
                <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5">Produk</th>
                    <th className="px-3 py-2.5 text-right">Kuantitas</th>
                    <th className="px-3 py-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {current.topProducts.map((row) => (
                    <tr key={row.name}>
                      <td className="px-3 py-2.5 font-medium text-slate-800">{row.name}</td>
                      <td className="px-3 py-2.5 text-right text-slate-600">{row.qty.toLocaleString("id-ID")}</td>
                      <td className="px-3 py-2.5 text-right font-medium text-slate-900">{money(row.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="rounded-xl border border-slate-200 p-4">
            <h2 className="text-sm font-bold text-slate-900">
              {sales ? "Pelanggan Teratas" : "Pembelian Per Vendor"}
            </h2>
            {current.topContacts.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">Belum ada data periode ini.</p>
            ) : (
              <table className="mt-3 w-full text-sm">
                <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5">{sales ? "Pelanggan" : "Vendor"}</th>
                    <th className="px-3 py-2.5 text-right">Tagihan</th>
                    <th className="px-3 py-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {current.topContacts.map((row) => (
                    <tr key={row.name}>
                      <td className="px-3 py-2.5 font-medium text-slate-800">{row.name}</td>
                      <td className="px-3 py-2.5 text-right text-slate-600">{row.qty}</td>
                      <td className="px-3 py-2.5 text-right font-medium text-slate-900">{money(row.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {sales ? (
          <div className="mt-5 rounded-xl border border-slate-200 p-4">
            <h2 className="text-sm font-bold text-slate-900">Penjualan per Salesperson</h2>
            {(current.salespeople || []).length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">
                Belum ada tagihan dengan Salesperson periode ini. Isi Salesperson di form Tambah
                Tagihan Penjualan.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {(current.salespeople || []).map((row) => {
                  const max = Math.max(1, ...(current.salespeople || []).map((r) => r.total));
                  return (
                    <div key={row.name} className="grid grid-cols-[140px_1fr_auto] items-center gap-3 text-sm">
                      <span className="truncate font-medium text-slate-800">{row.name}</span>
                      <span className="h-5 overflow-hidden rounded bg-slate-100">
                        <span
                          className="block h-full rounded bg-blue-600"
                          style={{ width: `${Math.max(2, (row.total / max) * 100)}%` }}
                        />
                      </span>
                      <span className="font-semibold text-slate-900">
                        {money(row.total)}{" "}
                        <span className="text-xs font-normal text-slate-500">({row.qty} tagihan)</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="mt-5 rounded-xl border border-slate-200 p-4">
            <h2 className="text-sm font-bold text-slate-900">Pembelian per Vendor</h2>
            {donutSegments(current.topContacts).length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">Belum ada data periode ini.</p>
            ) : (
              <div className="mt-4 flex flex-col items-center gap-6 sm:flex-row">
                <div
                  className="flex h-44 w-44 shrink-0 items-center justify-center rounded-full"
                  style={{
                    background: `conic-gradient(${donutSegments(current.topContacts)
                      .map((seg) => `${seg.color} ${seg.startDeg}deg ${seg.endDeg}deg`)
                      .join(", ")})`,
                  }}
                >
                  <div className="flex h-28 w-28 flex-col items-center justify-center rounded-full bg-white text-center">
                    <span className="text-[11px] text-slate-500">Total Pembelian</span>
                    <span className="px-2 text-sm font-bold text-slate-900">{money(kpi.total)}</span>
                  </div>
                </div>
                <ul className="w-full space-y-2 text-sm">
                  {donutSegments(current.topContacts).map((seg) => (
                    <li key={seg.name} className="flex items-center gap-2.5">
                      <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: seg.color }} />
                      <span className="flex-1 truncate font-medium text-slate-800">{seg.name}</span>
                      <span className="text-slate-500">
                        {seg.percent.toFixed(1).replace(".", ",")}%
                      </span>
                      <span className="font-semibold text-slate-900">{money(seg.total)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <div className="mt-5">
          <h2 className="text-sm font-bold text-slate-900">Alur Belum Selesai</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {data.unfinished.map((step) => (
              <Link
                key={step.label}
                prefetch={false}
                href={step.href}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-[13px] font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
              >
                {step.label}
                <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-slate-900">{step.count}</span>
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </Link>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
