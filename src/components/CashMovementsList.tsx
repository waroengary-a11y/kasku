"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";

export interface CashMovement {
  id: string;
  journalEntryId: string;
  entryNo: string;
  transDate: string;
  createdAt: string;
  accountId: string;
  accountName: string;
  accountCode: string;
  memo: string;
  description: string | null;
  sourceType: string;
  sourceLabel: string;
  amountIn: number;
  amountOut: number;
  runningBalance: number;
  createdByName: string | null;
  docNo: string | null;
}

export interface MovementAccount {
  id: string;
  code: string;
  name: string;
  balance: number;
}

const fmt = (v: number) => Math.round(v || 0).toLocaleString("id-ID");
const money = (v: number) =>
  new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(v || 0);

function formatDateTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Log mutasi Kas & Bank lengkap dari GET /api/cash-bank/movements
 * (50/halaman, tombol Muat Lagi pakai cursor). fixedAccountId untuk
 * halaman detail akun; tanpa itu tampil filter Semua + per akun.
 */
export function CashMovementsList({
  fixedAccountId,
  initialAccounts,
  refreshKey = 0,
  title = "Riwayat Mutasi Kas & Bank",
}: {
  fixedAccountId?: string;
  initialAccounts: MovementAccount[];
  refreshKey?: number;
  title?: string;
}) {
  const [filterAccountId, setFilterAccountId] = useState(fixedAccountId ?? "all");
  const [accounts, setAccounts] = useState<MovementAccount[]>(initialAccounts);
  const [movements, setMovements] = useState<CashMovement[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const requestSeq = useRef(0);

  const load = useCallback(
    async (accountId: string, cursor: string | null) => {
      const seq = ++requestSeq.current;
      try {
        const params = new URLSearchParams({ accountId, limit: "50" });
        if (cursor) params.set("cursor", cursor);
        const res = await fetch(`/api/cash-bank/movements?${params.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (seq !== requestSeq.current) return;
        if (!res.ok) {
          setError(data.error || "Gagal mengambil riwayat mutasi.");
          return;
        }
        setMovements((prev) =>
          cursor ? [...prev, ...(data.movements as CashMovement[])] : (data.movements as CashMovement[])
        );
        setNextCursor(data.nextCursor ?? null);
        if (Array.isArray(data.accounts)) setAccounts(data.accounts);
      } catch {
        if (seq === requestSeq.current) setError("Gagal mengambil riwayat mutasi.");
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    void load(filterAccountId, null);
  }, [filterAccountId, refreshKey, load]);

  return (
    <div className="bg-white rounded-2xl lg:rounded-xl border border-slate-100 lg:border-slate-200 shadow-xs overflow-hidden">
      <div className="px-4 lg:px-5 py-3.5 border-b border-slate-100 lg:border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-900">{title}</h2>
        {!fixedAccountId && (
          <select
            value={filterAccountId}
            onChange={(e) => {
              setLoading(true);
              setError("");
              setFilterAccountId(e.target.value);
            }}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white max-w-full"
            aria-label="Filter akun"
          >
            <option value="all">Semua Akun</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({money(a.balance)})
              </option>
            ))}
          </select>
        )}
      </div>

      {error && (
        <div className="m-4 p-3 rounded-lg bg-red-50 text-red-700 text-xs flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setError("");
              void load(filterAccountId, null);
            }}
            className="font-semibold underline"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {loading ? (
        <div className="px-4 py-10 text-center text-sm text-slate-400">
          Memuat riwayat mutasi...
        </div>
      ) : movements.length === 0 ? (
        <div className="px-4 py-10 text-center text-sm text-slate-400">
          Belum ada mutasi kas/bank.
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {movements.map((m) => {
            const isIn = m.amountIn > 0;
            const amount = isIn ? m.amountIn : m.amountOut;
            return (
              <li key={m.id} className="px-4 lg:px-5 py-3 flex items-start justify-between gap-3 hover:bg-slate-50">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${
                        isIn ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
                      }`}
                    >
                      {isIn ? <ArrowDownLeft className="w-3 h-3" /> : <ArrowUpRight className="w-3 h-3" />}
                      {m.sourceLabel}
                    </span>
                    {m.docNo && (
                      <span className="font-mono text-[11px] font-bold text-blue-600">{m.docNo}</span>
                    )}
                    <span className="font-mono text-[11px] text-slate-400">{m.entryNo}</span>
                  </div>
                  <div className="text-sm text-slate-800 break-words">
                    {m.memo}
                    {m.description && m.description !== m.memo ? ` — ${m.description}` : ""}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {formatDateTime(m.transDate)}
                    {!fixedAccountId && <> · {m.accountName}</>}
                    {m.createdByName && <> · oleh {m.createdByName}</>}
                  </div>
                </div>
                <div className="text-right flex-shrink-0">
                  <div className={`text-sm font-bold ${isIn ? "text-emerald-600" : "text-rose-600"}`}>
                    {isIn ? "+" : "−"}{fmt(amount)}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Saldo {fmt(m.runningBalance)}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {nextCursor && !loading && (
        <div className="px-4 py-3 border-t border-slate-100 text-center">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => {
              setLoadingMore(true);
              setError("");
              void load(filterAccountId, nextCursor);
            }}
            className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {loadingMore ? "Memuat..." : "Muat Lagi"}
          </button>
        </div>
      )}
    </div>
  );
}
