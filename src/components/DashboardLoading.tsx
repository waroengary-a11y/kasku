const quickLinks = ["Penjualan", "Pembelian", "Biaya", "Produk", "Laporan", "Kas & Bank", "Kasir POS", "Kontak"];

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
    <main className="min-h-full bg-slate-50 p-4 pb-10 lg:bg-transparent lg:p-6">
      {/* Mobile greeting and shortcut grid */}
      <div className="lg:hidden">
        <section className="relative overflow-hidden rounded-b-[32px] bg-gradient-to-b from-blue-700 to-blue-800 px-5 pb-16 pt-5 text-white">
          <Pulse className="h-7 w-44 bg-blue-500/60" />
          <Pulse className="mt-3 h-3 w-60 max-w-full bg-blue-500/50" />
        </section>
        <nav aria-label="Menu cepat" className="-mt-10 relative z-10 mx-1 grid grid-cols-4 gap-y-5 rounded-3xl border border-slate-100 bg-white p-4 shadow-xl sm:p-5">
          {quickLinks.map((label) => <div key={label} className="flex flex-col items-center gap-2">
            <Pulse className="h-12 w-12 rounded-2xl" />
            <span className="text-center text-[11px] font-medium text-slate-700">{label}</span>
          </div>)}
        </nav>

        <section className="mt-7">
          <h2 className="mb-3 text-base font-bold text-slate-900">Kas &amp; Bank</h2>
          <div className="no-scrollbar flex gap-3 overflow-x-auto pb-2"><BalanceCard /><BalanceCard /></div>
        </section>
        <section className="mt-5">
          <h2 className="mb-3 text-base font-bold text-slate-900">Performa Bisnis</h2>
          <div className="no-scrollbar flex gap-3 overflow-x-auto pb-3"><div className="min-w-[280px] flex-1"><ChartCard title="Saldo Kas & Bank" /></div><div className="min-w-[280px] flex-1"><ChartCard title="Pergerakan Kas" /></div></div>
        </section>
        <div className="mt-2 space-y-4"><SummaryCard title="Tagihan yang Perlu Kamu Bayar" /><SummaryCard title="Tagihan Pelanggan Terhutang" /><SummaryCard title="Biaya Bulan Berjalan" /><ChartCard title="Laba Rugi" /></div>
      </div>

      {/* Desktop dashboard widgets */}
      <div className="hidden space-y-5 lg:block">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-slate-900">Beranda</h1>
          <div className="flex gap-2"><Pulse className="h-9 w-52 rounded-lg" /><Pulse className="h-9 w-20 rounded-lg" /></div>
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
