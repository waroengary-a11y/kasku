"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import {
  isValidDateOnly,
  jakartaToday,
  presetDateRange,
  type CashDatePreset,
  type CashDateRange,
} from "@/lib/cash-bank-core";

const DATE_PRESETS: Array<{ key: CashDatePreset; label: string }> = [
  { key: "all", label: "Semua" },
  { key: "today", label: "Hari Ini" },
  { key: "yesterday", label: "Kemarin" },
  { key: "last7", label: "7 Hari Terakhir" },
  { key: "month", label: "Bulan Ini" },
  { key: "custom", label: "Tanggal Bebas" },
];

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
  // Saldo akhir rentang terfilter (halaman pertama saja; null di
  // halaman cursor supaya klien mempertahankan nilai pertama).
  endBalance?: number | null;
}

export interface CashMovementSummary {
  totalMasuk: number;
  totalKeluar: number;
  neto: number;
  jumlahMutasi: number;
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
  onFilterSummary,
}: {
  fixedAccountId?: string;
  initialAccounts: MovementAccount[];
  refreshKey?: number;
  title?: string;
  // Dipanggil tiap halaman pertama termuat: total + saldo akhir
  // rentang mengikuti filter akun+tanggal aktif (kartu saldo di
  // halaman induk ikut berubah, bukan saldo sekarang terus).
  onFilterSummary?: (info: {
    summary: CashMovementSummary;
    accounts: MovementAccount[];
    range: CashDateRange;
    accountId: string;
  }) => void;
}) {
  const [filterAccountId, setFilterAccountId] = useState(fixedAccountId ?? "all");
  const [datePreset, setDatePreset] = useState<CashDatePreset>("all");
  const [dateRange, setDateRange] = useState<CashDateRange>({ from: null, to: null });
  const [customFrom, setCustomFrom] = useState(jakartaToday());
  const [customTo, setCustomTo] = useState(jakartaToday());
  const [accounts, setAccounts] = useState<MovementAccount[]>(initialAccounts);
  const [movements, setMovements] = useState<CashMovement[]>([]);
  const [summary, setSummary] = useState<CashMovementSummary | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const requestSeq = useRef(0);

  const load = useCallback(
    async (accountId: string, range: CashDateRange, cursor: string | null) => {
      const seq = ++requestSeq.current;
      try {
        const params = new URLSearchParams({ accountId, limit: "50" });
        if (range.from) params.set("from", range.from);
        if (range.to) params.set("to", range.to);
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
        // Summary + saldo akhir rentang hanya dari halaman pertama;
        // Muat Lagi (cursor) tidak mengubah total.
        if (!cursor) {
          if (Array.isArray(data.accounts)) setAccounts(data.accounts);
          if (data.summary) {
            setSummary(data.summary as CashMovementSummary);
            onFilterSummary?.({
              summary: data.summary as CashMovementSummary,
              accounts: (data.accounts ?? []) as MovementAccount[],
              range,
              accountId,
            });
          }
        }
      } catch {
        if (seq === requestSeq.current) setError("Gagal mengambil riwayat mutasi.");
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    void load(filterAccountId, dateRange, null);
  }, [filterAccountId, dateRange, refreshKey, load]);

  const rangeActive = dateRange.from !== null || dateRange.to !== null;

  function applyPreset(preset: CashDatePreset) {
    setDatePreset(preset);
    setError("");
    if (preset === "custom") {
      setCustomFrom(dateRange.from ?? jakartaToday());
      setCustomTo(dateRange.to ?? jakartaToday());
      return;
    }
    setLoading(true);
    setDateRange(presetDateRange(preset));
  }

  function applyCustom() {
    if (!isValidDateOnly(customFrom) || !isValidDateOnly(customTo)) {
      setError("Tanggal Dari dan Sampai wajib diisi dengan benar.");
      return;
    }
    if (customFrom > customTo) {
      setError("Tanggal Dari tidak boleh sesudah tanggal Sampai.");
      return;
    }
    setError("");
    setLoading(true);
    setDateRange({ from: customFrom, to: customTo });
  }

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
                {a.name} ({money(a.endBalance ?? a.balance)})
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="px-4 lg:px-5 py-3 border-b border-slate-100 lg:border-slate-200 space-y-2.5">
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 -mx-1 px-1">
          {DATE_PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              onClick={() => applyPreset(preset.key)}
              className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border ${
                datePreset === preset.key
                  ? "bg-blue-600 border-blue-600 text-white"
                  : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
        {datePreset === "custom" && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-slate-500">
              Dari
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="mt-1 block px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
              />
            </label>
            <label className="text-xs text-slate-500">
              Sampai
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="mt-1 block px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
              />
            </label>
            <button
              type="button"
              onClick={applyCustom}
              className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
            >
              Terapkan
            </button>
          </div>
        )}
        {rangeActive && dateRange.from && dateRange.to && (
          <div className="text-[11px] text-slate-400">
            Menampilkan mutasi {dateRange.from} s.d. {dateRange.to} (WIB)
          </div>
        )}
        {/* Total mengikuti filter akun + tanggal (dihitung server
            atas semua mutasi terfilter, bukan 50 baris halaman). */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
          <div className="rounded-xl bg-emerald-50 px-3 py-2">
            <div className="text-[10px] font-bold uppercase text-emerald-700">Total Masuk</div>
            <div className="text-sm font-bold text-emerald-700">{summary ? fmt(summary.totalMasuk) : "—"}</div>
          </div>
          <div className="rounded-xl bg-rose-50 px-3 py-2">
            <div className="text-[10px] font-bold uppercase text-rose-700">Total Keluar</div>
            <div className="text-sm font-bold text-rose-700">{summary ? fmt(summary.totalKeluar) : "—"}</div>
          </div>
          <div className="rounded-xl bg-slate-50 px-3 py-2">
            <div className="text-[10px] font-bold uppercase text-slate-500">Neto</div>
            <div className={`text-sm font-bold ${summary && summary.neto < 0 ? "text-rose-600" : "text-slate-900"}`}>
              {summary ? fmt(summary.neto) : "—"}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 px-3 py-2">
            <div className="text-[10px] font-bold uppercase text-slate-500">Mutasi</div>
            <div className="text-sm font-bold text-slate-900">
              {summary ? `${summary.jumlahMutasi.toLocaleString("id-ID")} transaksi` : "—"}
            </div>
          </div>
        </div>
        <div className="text-[11px] text-slate-400">
          Total untuk {fixedAccountId || filterAccountId !== "all"
            ? accounts.find((a) => a.id === (fixedAccountId ?? filterAccountId))?.name ?? "akun terpilih"
            : "semua akun kas/bank"}
          {rangeActive && dateRange.from && dateRange.to
            ? ` · ${dateRange.from} s.d. ${dateRange.to} (WIB)`
            : " · semua tanggal"}
        </div>
      </div>

      {error && (
        <div className="m-4 p-3 rounded-lg bg-red-50 text-red-700 text-xs flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setError("");
              void load(filterAccountId, dateRange, null);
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
        <div className="px-4 py-10 text-center text-sm text-slate-400 space-y-3">
          <div>{rangeActive ? "Tidak ada mutasi pada rentang tanggal ini" : "Belum ada mutasi kas/bank."}</div>
          {rangeActive && (
            <button
              type="button"
              onClick={() => applyPreset("all")}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Reset ke Semua
            </button>
          )}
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
              void load(filterAccountId, dateRange, nextCursor);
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
