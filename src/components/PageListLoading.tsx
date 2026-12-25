import Link from "next/link";
import { Plus, Search } from "lucide-react";

// Kerangka loading berbentuk layar aslinya (pola Kledo): judul,
// tombol aksi asli, kontrol filter/cari/tab asli, header kolom tabel
// asli, lalu baris skeleton tipis sejajar kolom. Konfigurasi per
// layar ada di AppLoadingContent dan diambil dari komponen layar
// masing-masing — jangan karang tombol/kolom yang tidak ada.
export type PageLoadingConfig = {
  title: string;
  subtitle?: string;
  action?: string;
  href?: string;
  secondaryActions?: string[];
  search?: string;
  selectLabel?: string;
  columns: string[];
  rightColumns?: string[];
  checkbox?: boolean;
  tabs?: string[];
  summaryLabels?: string[];
  mobileSummaryLabels?: string[];
  mobileSegmented?: { labels: string[]; active: string };
  fabLabel?: string;
  grid?: boolean;
};

function Bar({ className }: { className: string }) {
  return <span className={`block h-3.5 animate-pulse rounded-full bg-slate-200 ${className}`} />;
}

export function PageListLoading({ config }: { config: PageLoadingConfig }) {
  const right = new Set(config.rightColumns ?? []);
  return (
    <div className="w-full space-y-4 lg:space-y-5" aria-label="Memuat" aria-busy="true">
      {config.mobileSegmented && (
        <div className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1 lg:hidden">
          {config.mobileSegmented.labels.map((label) => (
            <span
              key={label}
              className={`rounded-xl px-3 py-2 text-center text-sm font-bold ${
                label === config.mobileSegmented?.active
                  ? "bg-white text-blue-700 shadow-sm"
                  : "text-slate-500"
              }`}
            >
              {label}
            </span>
          ))}
        </div>
      )}

      {/* Header desktop: judul besar + tombol aksi asli layar itu.
          Di mobile layar-layar ini tidak punya h1 (langsung cari/tab). */}
      <header className="hidden flex-wrap items-center justify-between gap-4 lg:flex">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{config.title}</h1>
          {config.subtitle && <p className="text-sm text-slate-500">{config.subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(config.secondaryActions ?? []).map((label) => (
            <button
              key={label}
              type="button"
              disabled
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 opacity-90"
            >
              {label}
            </button>
          ))}
          {config.action &&
            (config.href ? (
              <Link
                prefetch={false}
                href={config.href}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                <Plus className="h-4 w-4" />
                {config.action}
              </Link>
            ) : (
              <button
                type="button"
                disabled
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white opacity-90"
              >
                <Plus className="h-4 w-4" />
                {config.action}
              </button>
            ))}
        </div>
      </header>

      {config.summaryLabels && (
        <section className="hidden grid-cols-1 gap-4 sm:grid-cols-3 lg:grid">
          {config.summaryLabels.map((label) => (
            <div key={label} className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-medium uppercase text-slate-500">{label}</div>
              <Bar className="mt-2 h-5 w-32" />
            </div>
          ))}
        </section>
      )}
      {config.mobileSummaryLabels && (
        <section className="grid grid-cols-2 gap-2.5 lg:hidden">
          {config.mobileSummaryLabels.map((label) => (
            <div key={label} className="rounded-2xl border border-slate-100 bg-white p-3.5 shadow-xs">
              <div className="text-[11px] font-semibold uppercase text-slate-400">{label}</div>
              <Bar className="mt-1.5 w-24" />
            </div>
          ))}
        </section>
      )}

      {(config.tabs || config.search || config.selectLabel) && (
        <div className="flex flex-wrap items-center gap-3">
          {config.tabs && (
            <nav className="no-scrollbar flex gap-2 overflow-x-auto pb-0.5" aria-label="Filter">
              {config.tabs.map((tab, index) => (
                <span
                  key={tab}
                  className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-bold lg:py-2 ${
                    index === 0
                      ? "bg-slate-900 text-white shadow-xs"
                      : "border border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  {tab}
                </span>
              ))}
            </nav>
          )}
          {config.search && (
            <div className="relative w-full lg:w-72">
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                readOnly
                disabled
                placeholder={config.search}
                className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm shadow-xs lg:rounded-lg lg:border-slate-300 lg:py-2 lg:shadow-none"
              />
            </div>
          )}
          {config.selectLabel && (
            <select
              disabled
              aria-label={config.selectLabel}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
              defaultValue={config.selectLabel}
            >
              <option>{config.selectLabel}</option>
            </select>
          )}
        </div>
      )}

      {config.grid ? (
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 10 }, (_, item) => (
            <article key={item} className="overflow-hidden rounded-xl border border-slate-200 bg-white p-3">
              <div className="aspect-square w-full animate-pulse rounded-lg bg-slate-100" />
              <Bar className="mt-3 w-4/5" />
              <Bar className="mt-2 h-3 w-2/5 bg-slate-100" />
            </article>
          ))}
        </section>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-xs lg:rounded-xl lg:border-slate-200 lg:shadow-none">
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
                <tr>
                  {config.checkbox && (
                    <th className="w-10 px-3 py-3">
                      <span className="block h-4 w-4 rounded border border-slate-300 bg-white" />
                    </th>
                  )}
                  {config.columns.map((column) => (
                    <th
                      key={column}
                      className={`whitespace-nowrap px-4 py-3 ${right.has(column) ? "text-right" : ""}`}
                    >
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {Array.from({ length: 7 }, (_, row) => (
                  <tr key={row}>
                    {config.checkbox && (
                      <td className="px-3 py-4">
                        <span className="block h-4 w-4 rounded border border-slate-200" />
                      </td>
                    )}
                    {config.columns.map((column, cell) => (
                      <td key={column} className="px-4 py-4">
                        <Bar
                          className={
                            right.has(column)
                              ? "ml-auto w-20"
                              : cell === 0
                                ? "w-24"
                                : cell % 3 === 1
                                  ? "w-32 max-w-full"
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
          <div className="space-y-3 p-3 lg:hidden">
            {Array.from({ length: 5 }, (_, row) => (
              <article key={row} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-xs">
                <div className="flex items-center justify-between gap-3">
                  <Bar className="w-2/5" />
                  <Bar className="w-20" />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-slate-100 pt-3">
                  {config.columns.slice(0, 4).map((column) => (
                    <div key={column}>
                      <div className="mb-1.5 text-[11px] font-semibold uppercase text-slate-400">
                        {column}
                      </div>
                      <Bar className="w-24 max-w-full" />
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {config.fabLabel && config.href && (
        <Link
          prefetch={false}
          href={config.href}
          aria-label={config.fabLabel}
          className="fixed bottom-6 right-5 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-white shadow-xl shadow-blue-600/30 lg:hidden"
        >
          <Plus className="h-6 w-6" />
        </Link>
      )}
    </div>
  );
}
