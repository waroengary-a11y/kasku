import Link from "next/link";
import { BarChart3, CreditCard, Package, Printer, Search, ShoppingBag, ShoppingCart, Store, Users, Wallet } from "lucide-react";

// Ikon menu cepat itu lokal (tidak butuh data server): tampil asli dan
// bisa diketuk sejak kerangka pertama, sama persis DashboardClient —
// yang menunggu data hanya area angka di bawahnya.
const quickLinks = [
  { label: "Penjualan", href: "/penjualan", icon: ShoppingBag, bg: "bg-[#e6f9f0]", color: "text-[#10b981]" },
  { label: "Pembelian", href: "/pembelian", icon: ShoppingCart, bg: "bg-[#e0f2fe]", color: "text-[#0284c7]" },
  { label: "Biaya", href: "/biaya", icon: Wallet, bg: "bg-[#ffedd5]", color: "text-[#ea580c]" },
  { label: "Produk", href: "/produk", icon: Package, bg: "bg-[#fef3c7]", color: "text-[#d97706]" },
  { label: "Laporan", href: "/laporan", icon: BarChart3, bg: "bg-[#f3e8ff]", color: "text-[#9333ea]" },
  { label: "Kas & Bank", href: "/kas-bank", icon: CreditCard, bg: "bg-[#ccfbf1]", color: "text-[#0d9488]" },
  { label: "Kasir POS", href: "/kasir", icon: Store, bg: "bg-[#e0e7ff]", color: "text-[#4f46e5]" },
  { label: "Kontak", href: "/kontak", icon: Users, bg: "bg-[#ffe4e6]", color: "text-[#e11d48]" },
];

function Pulse({ className }: { className: string }) {
  return <div className={`animate-pulse rounded bg-slate-200 ${className}`} />;
}

function ChartCard({ title, tall = false }: { title: string; tall?: boolean }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">{title}</h2>
        <Pulse className="h-7 w-16 rounded-lg" />
      </div>
      <div className="mt-4 flex items-end gap-2 border-b border-slate-100 px-2 pt-2" style={{ height: tall ? 150 : 112 }}>
        {[38, 65, 48, 78, 56, 88, 62, 72, 44, 82, 58, 68].map((height, index) => (
          <div key={index} className="flex-1 animate-pulse rounded-t-md bg-slate-200" style={{ height: `${height}%` }} />
        ))}
      </div>
      <div className="mt-3 flex justify-between"><Pulse className="h-3 w-12" /><Pulse className="h-3 w-12" /><Pulse className="h-3 w-12" /></div>
    </section>
  );
}

function BalanceCard() {
  return (
    <section className="min-w-[190px] flex-1 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex items-center gap-3">
        <Pulse className="h-10 w-10 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1 space-y-2"><Pulse className="h-3 w-20" /><Pulse className="h-4 w-28 max-w-full" /></div>
      </div>
    </section>
  );
}

function SummaryCard({ title }: { title: string }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
      <div className="flex items-center justify-between gap-3"><h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">{title}</h2><Pulse className="h-6 w-12 rounded-lg" /></div>
      <div className="mt-4 space-y-3"><Pulse className="h-4 w-3/4" /><Pulse className="h-4 w-2/3" /><Pulse className="h-20 w-full rounded-xl" /></div>
    </section>
  );
}

export function DashboardLoading() {
  return (
    <main className="min-h-full bg-slate-50 pb-10 lg:bg-transparent" aria-label="Memuat beranda" aria-busy="true">
      {/* Mobile greeting and shortcut grid */}
      <div className="lg:hidden">
        <section className="relative overflow-hidden rounded-b-[32px] bg-gradient-to-b from-blue-700 to-blue-800 px-5 pb-16 pt-5 text-white">
          <Pulse className="h-7 w-44 bg-blue-500/60" />
          <Pulse className="mt-3 h-3 w-60 max-w-full bg-blue-500/50" />
        </section>
        <nav aria-label="Menu cepat" className="-mt-10 relative z-10 mx-4 grid grid-cols-4 gap-y-5 rounded-3xl border border-slate-100 bg-white p-4 shadow-xl sm:p-5">
          {quickLinks.map((item) => { const ItemIcon = item.icon; return (
            <Link prefetch={false} key={item.label} href={item.href} className="flex flex-col items-center gap-2">
              <span className={`flex h-12 w-12 items-center justify-center rounded-2xl ${item.bg}`}>
                <ItemIcon className={`h-6 w-6 ${item.color}`} />
              </span>
              <span className="text-center text-[11px] font-medium text-slate-700">{item.label}</span>
            </Link>
          ); })}
        </nav>

        <section className="mt-7 px-4">
          <h2 className="mb-3 text-base font-bold text-slate-900">Kas &amp; Bank</h2>
          <div className="no-scrollbar flex gap-3 overflow-x-auto pb-2"><BalanceCard /><BalanceCard /></div>
        </section>
        <section className="mt-5 px-4">
          <h2 className="mb-3 text-base font-bold text-slate-900">Performa Bisnis</h2>
          <div className="no-scrollbar flex gap-3 overflow-x-auto pb-3"><div className="min-w-[280px] flex-1"><ChartCard title="Saldo Kas & Bank" /></div><div className="min-w-[280px] flex-1"><ChartCard title="Pergerakan Kas" /></div></div>
        </section>
        <div className="mt-2 space-y-4 px-4"><SummaryCard title="Tagihan yang Perlu Kamu Bayar" /><SummaryCard title="Tagihan Pelanggan Terhutang" /><SummaryCard title="Biaya Bulan Berjalan" /><ChartCard title="Laba Rugi" /></div>
      </div>

      {/* Desktop dashboard widgets */}
      <div className="hidden space-y-5 lg:block">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-slate-900">Beranda</h1>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input readOnly disabled placeholder="Cari widget..." className="w-52 rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-sm" />
            </div>
            <button type="button" disabled className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 opacity-80">
              <Printer className="h-4 w-4" /> Print
            </button>
          </div>
        </header>
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
          <ChartCard title="Kas & Bank" tall />
          <SummaryCard title="Tagihan yang Perlu Kamu Bayar" />
          <SummaryCard title="Biaya Bulan Berjalan" />
          <ChartCard title="Total Keluar Masuk Kas" tall />
          <ChartCard title="Laba Rugi" tall />
          <SummaryCard title="Net Pergerakan Akun" />
          <SummaryCard title="Tagihan Pelanggan Terhutang" />
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="mb-4 text-xs font-bold uppercase tracking-wider text-slate-600">Transaksi Terbaru</h2>
            <div className="divide-y divide-slate-100">{Array.from({ length: 5 }, (_, i) => <div key={i} className="flex items-center justify-between gap-4 py-4"><div className="space-y-2"><Pulse className="h-4 w-36" /><Pulse className="h-3 w-24" /></div><Pulse className="h-4 w-24" /></div>)}</div>
          </section>
        </div>
      </div>
    </main>
  );
}

// Beranda kasir (CashierDashboardClient): sapaan + status shift,
// kartu Total Saldo/Saldo Tunai/Saldo QRIS, Ringkasan Transaksi.
export function CashierDashboardLoading() {
  const cards = ["Total Saldo", "Saldo Tunai", "Saldo QRIS"];
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4" aria-label="Memuat beranda kasir" aria-busy="true">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-2">
            <h1 className="text-lg font-bold text-slate-900 sm:text-xl">Halo</h1>
            <Pulse className="h-3 w-56 max-w-full" />
          </div>
          <Pulse className="h-11 w-48 rounded-xl" />
        </div>
      </section>
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {cards.map((label, index) => (
          <div
            key={label}
            className={
              index === 0
                ? "rounded-2xl bg-gradient-to-br from-blue-700 to-blue-800 p-4 text-white shadow-sm sm:p-5"
                : "rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5"
            }
          >
            <span className={`text-xs font-semibold uppercase tracking-wide ${index === 0 ? "text-blue-100" : "text-slate-500"}`}>
              {label}
            </span>
            <Pulse className={`mt-3 h-7 w-32 ${index === 0 ? "bg-blue-500/60" : ""}`} />
            <Pulse className={`mt-2 h-3 w-24 ${index === 0 ? "bg-blue-500/50" : ""}`} />
          </div>
        ))}
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <h2 className="text-sm font-bold text-slate-900 sm:text-base">Ringkasan Transaksi</h2>
        <div className="mt-4 divide-y divide-slate-100">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex items-center justify-between gap-4 py-3">
              <div className="space-y-2">
                <Pulse className="h-3.5 w-40 max-w-full" />
                <Pulse className="h-3 w-28" />
              </div>
              <Pulse className="h-3.5 w-24" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
