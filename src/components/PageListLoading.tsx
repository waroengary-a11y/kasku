import Link from "next/link";
import { Plus, Search } from "lucide-react";

export type PageLoadingConfig = {
  title: string;
  action?: string;
  href?: string;
  search?: string;
  columns: string[];
  tabs?: string[];
  summary?: boolean;
  grid?: boolean;
};

export function PageListLoading({ config }: { config: PageLoadingConfig }) {
  return (
    <main className="w-full space-y-5 p-4 lg:p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-slate-900">{config.title}</h1>
        {config.action && (config.href ? <Link prefetch={false} href={config.href} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white">
          <Plus className="h-4 w-4" />{config.action}
        </Link> : <button type="button" disabled className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white opacity-90">
          <Plus className="h-4 w-4" />{config.action}
        </button>)}
      </header>

      {config.summary && <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((item) => <div key={item} className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="h-3 w-24 animate-pulse rounded bg-slate-200" />
          <div className="mt-3 h-6 w-32 animate-pulse rounded bg-slate-100" />
        </div>)}
      </section>}

      {config.search && <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input readOnly placeholder={config.search} className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm" />
      </div>}

      {config.tabs && <nav className="no-scrollbar flex gap-2 overflow-x-auto border-b border-slate-200 pb-2">
        {config.tabs.map((tab, index) => <span key={tab} className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-medium ${index === 0 ? "bg-blue-600 text-white" : "border border-slate-200 bg-white text-slate-600"}`}>{tab}</span>)}
      </nav>}

      {config.grid ? <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
        {Array.from({ length: 10 }, (_, item) => <article key={item} className="animate-pulse overflow-hidden rounded-xl border border-slate-200 bg-white p-3">
          <div className="aspect-square w-full rounded-lg bg-slate-100" />
          <div className="mt-3 h-4 w-4/5 rounded bg-slate-200" />
          <div className="mt-2 h-3 w-2/5 rounded bg-slate-100" />
        </article>)}
      </section> : <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600"><tr>{config.columns.map((column) => <th key={column} className="whitespace-nowrap px-4 py-3">{column}</th>)}</tr></thead>
            <tbody className="animate-pulse divide-y divide-slate-100">{Array.from({ length: 7 }, (_, row) => <tr key={row}>{config.columns.map((column, cell) => <td key={column} className="px-4 py-5"><span className={`block h-4 rounded bg-slate-200 ${cell === 0 ? "w-24" : cell === config.columns.length - 1 ? "ml-auto w-20" : "w-28 max-w-full"}`} /></td>)}</tr>)}</tbody>
          </table>
        </div>
        <div className="space-y-3 p-3 lg:hidden">{Array.from({ length: 5 }, (_, row) => <article key={row} className="animate-pulse rounded-xl border border-slate-100 p-4">
          <div className="mb-4 h-4 w-2/5 rounded bg-slate-200" />
          <div className="grid grid-cols-2 gap-x-4 gap-y-3">{config.columns.slice(1, 5).map((column) => <div key={column}><div className="mb-2 h-3 w-16 rounded bg-slate-100" /><div className="h-4 w-24 max-w-full rounded bg-slate-200" /></div>)}</div>
        </article>)}</div>
      </section>
      }
    </main>
  );
}
