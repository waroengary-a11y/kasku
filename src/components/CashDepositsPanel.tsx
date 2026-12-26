"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Banknote, Check, X } from "lucide-react";
import { CurrencyInput } from "@/components/CurrencyInput";

export interface CashDeposit {
  id: string;
  cashierId: string;
  cashierName: string;
  fromAccountId: string;
  fromAccountName: string;
  toAccountId: string;
  toAccountName: string;
  amount: number;
  status: string;
  note: string | null;
  shiftId: string | null;
  createdAt: string;
  confirmedByName: string | null;
  confirmedAt: string | null;
  rejectReason: string | null;
  ageDays: number;
}

interface DepositsResponse {
  deposits: CashDeposit[];
  summary: {
    pendingTotal: number;
    pendingCount: number;
    byCashier: Array<{
      cashierId: string;
      cashierName: string;
      pendingTotal: number;
      pendingCount: number;
    }>;
  };
  context: {
    fromAccount: { id: string; name: string; balance: number } | null;
    toAccount: { id: string; name: string } | null;
    pendingTotalSaya: number;
  };
}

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
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ageLabel(ageDays: number) {
  return ageDays <= 0 ? "hari ini" : `${ageDays} hari lalu`;
}

function statusBadge(status: string) {
  if (status === "MENUNGGU")
    return "bg-amber-50 text-amber-700 border-amber-200";
  if (status === "DITERIMA")
    return "bg-emerald-50 text-emerald-700 border-emerald-200";
  return "bg-rose-50 text-rose-700 border-rose-200";
}

function useDeposits() {
  const [data, setData] = useState<DepositsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [forbidden, setForbidden] = useState(false);

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/cash-deposits");
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Gagal mengambil data setoran.");
        return;
      }
      setData(json as DepositsResponse);
    } catch {
      setError("Gagal mengambil data setoran.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, loading, error, forbidden, reload, setError };
}

/**
 * Panel owner di /kas-bank: setoran MENUNGGU (Terima/Tolak),
 * total belum disetor per kasir, riwayat setoran.
 */
export function OwnerDepositsPanel({ onChanged }: { onChanged?: () => void }) {
  const { data, loading, error, reload, setError } = useDeposits();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  async function confirm(id: string, action: "accept" | "reject") {
    setBusyId(id);
    setError("");
    try {
      const res = await fetch(`/api/cash-deposits/${id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          reason: action === "reject" ? rejectReason.trim() || undefined : undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Gagal memproses setoran.");
        return;
      }
      setRejectingId(null);
      setRejectReason("");
      await reload();
      onChanged?.();
    } catch {
      setError("Gagal memproses setoran.");
    } finally {
      setBusyId(null);
    }
  }

  const pending = data?.deposits.filter((d) => d.status === "MENUNGGU") ?? [];
  const history = data?.deposits.filter((d) => d.status !== "MENUNGGU") ?? [];

  return (
    <div className="bg-white rounded-2xl lg:rounded-xl border border-slate-100 lg:border-slate-200 shadow-xs overflow-hidden">
      <div className="px-4 lg:px-5 py-3.5 border-b border-slate-100 lg:border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-900">Setoran Kasir</h2>
        {data && data.summary.pendingCount > 0 && (
          <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-[11px] font-semibold">
            {data.summary.pendingCount} menunggu · {money(data.summary.pendingTotal)}
          </span>
        )}
      </div>

      {error && (
        <div className="m-4 p-3 rounded-lg bg-red-50 text-red-700 text-xs">{error}</div>
      )}

      {loading ? (
        <div className="px-4 py-8 text-center text-sm text-slate-400">Memuat setoran...</div>
      ) : (
        <div className="divide-y divide-slate-100">
          {data && data.summary.byCashier.length > 0 && (
            <div className="px-4 lg:px-5 py-3 flex flex-wrap gap-2">
              {data.summary.byCashier.map((c) => (
                <span
                  key={c.cashierId}
                  className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-medium text-slate-700"
                >
                  {c.cashierName}: belum disetor {money(c.pendingTotal)} ({c.pendingCount}x)
                </span>
              ))}
            </div>
          )}

          {pending.length === 0 && history.length === 0 && (
            <div className="px-4 py-8 text-center text-sm text-slate-400">
              Belum ada setoran kasir.
            </div>
          )}

          {pending.map((d) => (
            <div key={d.id} className="px-4 lg:px-5 py-3 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900">
                    {d.cashierName} · {money(d.amount)}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {d.fromAccountName} → {d.toAccountName} · {formatDateTime(d.createdAt)} ·{" "}
                    {ageLabel(d.ageDays)}
                  </div>
                  {d.note && <div className="text-xs text-slate-600">{d.note}</div>}
                </div>
                <div className="flex gap-1.5 flex-shrink-0">
                  <button
                    type="button"
                    disabled={busyId === d.id}
                    onClick={() => void confirm(d.id, "accept")}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" /> Terima
                  </button>
                  <button
                    type="button"
                    disabled={busyId === d.id}
                    onClick={() => {
                      setRejectingId(rejectingId === d.id ? null : d.id);
                      setRejectReason("");
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-300 text-rose-600 text-xs font-semibold hover:bg-rose-50 disabled:opacity-50"
                  >
                    <X className="w-3.5 h-3.5" /> Tolak
                  </button>
                </div>
              </div>
              {rejectingId === d.id && (
                <div className="flex gap-2">
                  <input
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Alasan tolak (boleh kosong)"
                    className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-xs"
                  />
                  <button
                    type="button"
                    disabled={busyId === d.id}
                    onClick={() => void confirm(d.id, "reject")}
                    className="px-3 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
                  >
                    Tolak Setoran
                  </button>
                </div>
              )}
            </div>
          ))}

          {history.length > 0 && (
            <div className="px-4 lg:px-5 py-3 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
                Riwayat Setoran
              </div>
              {history.map((d) => (
                <div key={d.id} className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm text-slate-800">
                      {d.cashierName} · {money(d.amount)}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {d.fromAccountName} → {d.toAccountName} · {formatDateTime(d.createdAt)}
                      {d.confirmedByName && <> · oleh {d.confirmedByName}</>}
                      {d.rejectReason && <> · {d.rejectReason}</>}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold flex-shrink-0 ${statusBadge(d.status)}`}
                  >
                    {d.status === "MENUNGGU" ? "Menunggu diterima owner" : d.status === "DITERIMA" ? "Diterima" : "Ditolak"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Kartu kecil kasir (Beranda kasir + /kas-bank non-owner): saldo
 * kas asal, total menunggu diterima owner, tombol Setor ke Owner,
 * daftar setoran sendiri ringkas.
 */
export function CashierDepositCard() {
  const { data, loading, error, forbidden, reload, setError } = useDeposits();
  const [showModal, setShowModal] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const mutationId = useRef<string | null>(null);

  if (forbidden) return null;

  const ctx = data?.context;
  const own = data?.deposits ?? [];

  function openModal() {
    mutationId.current = crypto.randomUUID();
    setAmount("");
    setNote("");
    setError("");
    setShowModal(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/cash-deposits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: Number(amount),
          note: note.trim() || undefined,
          clientMutationId: mutationId.current ?? undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Gagal membuat setoran.");
        return;
      }
      setShowModal(false);
      await reload();
    } catch {
      setError("Gagal membuat setoran.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-600 flex-shrink-0">
            <Banknote size={17} />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900">Setor ke Owner</h2>
            <p className="text-[11px] text-slate-500 truncate">
              {loading
                ? "Memuat saldo kas..."
                : ctx?.fromAccount
                  ? `${ctx.fromAccount.name} · saldo ${money(ctx.fromAccount.balance)}`
                  : "Akun kas asal belum ada"}
              {ctx && ctx.pendingTotalSaya > 0 && (
                <> · menunggu diterima {money(ctx.pendingTotalSaya)}</>
              )}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={loading || !ctx?.fromAccount || !ctx?.toAccount}
          onClick={openModal}
          className="px-3.5 py-2 rounded-xl bg-amber-500 text-white text-xs font-bold hover:bg-amber-600 disabled:opacity-50 flex-shrink-0"
        >
          Setor
        </button>
      </div>

      {!loading && ctx && !ctx.toAccount && (
        <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
          Akun Kas Tunai Owner belum ada. Minta owner membuat akun kas bernama Kas Tunai
          Owner dulu.
        </p>
      )}
      {error && !showModal && (
        <p className="text-[11px] text-red-700 bg-red-50 rounded-lg px-2.5 py-1.5">{error}</p>
      )}

      {own.length > 0 && (
        <ul className="divide-y divide-slate-100">
          {own.map((d) => (
            <li key={d.id} className="py-2 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-800">{money(d.amount)}</div>
                <div className="text-[11px] text-slate-400">
                  {formatDateTime(d.createdAt)} · {ageLabel(d.ageDays)}
                  {d.rejectReason && <> · {d.rejectReason}</>}
                </div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold flex-shrink-0 ${statusBadge(d.status)}`}
              >
                {d.status === "MENUNGGU" ? "Menunggu diterima owner" : d.status === "DITERIMA" ? "Diterima" : "Ditolak"}
              </span>
            </li>
          ))}
        </ul>
      )}

      {showModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">Setor ke Owner</h3>
            <p className="text-xs text-slate-500">
              Dari {ctx?.fromAccount?.name} (saldo {money(ctx?.fromAccount?.balance ?? 0)}) ke{" "}
              {ctx?.toAccount?.name}. Uang pindah setelah owner menerima setoran ini.
            </p>
            {error && <div className="p-3 rounded-lg bg-red-50 text-red-700 text-xs">{error}</div>}
            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jumlah Setor
                </label>
                <CurrencyInput
                  value={amount}
                  onValueChange={setAmount}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-right"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Catatan (boleh kosong)
                </label>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Contoh: setor hasil shift pagi"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting || !Number(amount)}
                  className="px-4 py-2 text-sm bg-amber-500 text-white rounded-lg font-semibold hover:bg-amber-600 disabled:opacity-50"
                >
                  {submitting ? "Mengirim..." : "Kirim Setoran"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
