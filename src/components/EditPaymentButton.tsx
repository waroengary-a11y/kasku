"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2, X } from "lucide-react";

// Edit Pembayaran transaksi POS di Detail Transaksi (Pages = APK):
// ubah metode Tunai/QRIS/Transfer Bank + akun kas/bank, pembayaran
// gabungan dirinci per kaki, total wajib sama total transaksi, alasan
// wajib. Server menegakkan kasir sendiri shift aktif / Owner semua;
// channel online ditolak (piutang platform).
const METHODS = ["Tunai", "QRIS", "Transfer Bank"] as const;

interface Leg {
  method: string;
  amount: string;
  cashAccountId: string;
}
interface AccountOption {
  id: string;
  code: string;
  name: string;
}

function formatRp(amount: number) {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

export function EditPaymentButton({
  transactionId,
  transactionNo,
  grandTotal,
  onDone,
}: {
  transactionId: string;
  transactionNo: string;
  grandTotal: number;
  onDone?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [legs, setLegs] = useState<Leg[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const total = legs.reduce((sum, leg) => sum + (Number(leg.amount) || 0), 0);
  const totalOk = total === Math.round(grandTotal);

  async function openForm() {
    setOpen(true);
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/pos/transactions/${transactionId}/payment`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal memuat data pembayaran.");
      if (data.canEditPayment === false) throw new Error(data.editPaymentReason || "Pembayaran tidak bisa diedit.");
      setAccounts(Array.isArray(data.accounts) ? data.accounts : []);
      setLegs(
        (Array.isArray(data.payments) ? data.payments : []).map(
          (p: { method: string; amount: number; cashAccountId: string }) => ({
            method: METHODS.includes(p.method as (typeof METHODS)[number]) ? p.method : "Tunai",
            amount: String(Math.round(Number(p.amount) || 0)),
            cashAccountId: p.cashAccountId,
          }),
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat data pembayaran.");
    } finally {
      setLoading(false);
    }
  }

  function updateLeg(index: number, patch: Partial<Leg>) {
    setLegs((prev) => prev.map((leg, i) => (i === index ? { ...leg, ...patch } : leg)));
  }

  function addLeg() {
    const used = new Set(legs.map((l) => l.method));
    const method = METHODS.find((m) => !used.has(m));
    if (!method) return;
    setLegs((prev) => [...prev, { method, amount: "", cashAccountId: accounts[0]?.id ?? "" }]);
  }

  async function submit() {
    if (!totalOk) {
      setError(`Total pembayaran ${formatRp(total)} harus sama persis dengan total transaksi ${formatRp(grandTotal)}.`);
      return;
    }
    if (reason.trim().length < 3) {
      setError("Alasan edit pembayaran wajib diisi.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/pos/transactions/${transactionId}/payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: reason.trim(),
          payments: legs.map((leg) => ({
            method: leg.method,
            amount: Number(leg.amount) || 0,
            cashAccountId: leg.cashAccountId,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal mengedit pembayaran.");
      setOpen(false);
      setReason("");
      alert(`Pembayaran ${transactionNo} diubah menjadi ${data.paymentMethod ?? ""}. Tercatat di log.`);
      onDone?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal mengedit pembayaran.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label={`Edit pembayaran ${transactionNo}`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          void openForm();
        }}
        className="inline-flex h-[38px] items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3.5 text-sm font-semibold text-[#1d4ed8] hover:bg-blue-50"
      >
        <Pencil size={16} />
        Edit Pembayaran
      </button>
      {open && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
          onClick={() => !busy && setOpen(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900">Edit Pembayaran {transactionNo}</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Total transaksi {formatRp(grandTotal)}. Ubah metode/akun, atau bagi jadi
                  pembayaran gabungan. Stok tidak berubah, tercatat di log.
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup"
                disabled={busy}
                onClick={() => setOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>
            {loading ? (
              <p className="py-8 text-center text-sm text-slate-500">Memuat pembayaran…</p>
            ) : (
              <>
                <div className="space-y-3">
                  {legs.map((leg, i) => (
                    <div key={i} className="rounded-2xl border border-slate-200 p-3">
                      <div className="flex items-center gap-2">
                        <select
                          aria-label="Metode pembayaran"
                          value={leg.method}
                          onChange={(e) => updateLeg(i, { method: e.target.value })}
                          className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold outline-none focus:border-[#1d4ed8]"
                        >
                          {METHODS.map((m) => (
                            <option key={m} value={m} disabled={m !== leg.method && legs.some((l) => l.method === m)}>
                              {m}
                            </option>
                          ))}
                        </select>
                        {legs.length > 1 && (
                          <button
                            type="button"
                            aria-label="Hapus baris pembayaran"
                            onClick={() => setLegs((prev) => prev.filter((_, j) => j !== i))}
                            className="rounded-lg p-2 text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 size={17} />
                          </button>
                        )}
                      </div>
                      <label className="mt-2 block text-xs font-bold text-slate-600">Nominal</label>
                      <input
                        aria-label={`Nominal ${leg.method}`}
                        inputMode="numeric"
                        value={leg.amount}
                        onChange={(e) => updateLeg(i, { amount: e.target.value.replace(/[^0-9]/g, "") })}
                        placeholder="0"
                        className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold outline-none focus:border-[#1d4ed8]"
                      />
                      <label className="mt-2 block text-xs font-bold text-slate-600">Akun kas/bank</label>
                      <select
                        aria-label={`Akun kas/bank ${leg.method}`}
                        value={leg.cashAccountId}
                        onChange={(e) => updateLeg(i, { cashAccountId: e.target.value })}
                        className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-[#1d4ed8]"
                      >
                        <option value="">Pilih akun…</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
                {legs.length < METHODS.length && (
                  <button
                    type="button"
                    onClick={addLeg}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-extrabold text-[#1d4ed8]"
                  >
                    <Plus size={14} /> Tambah baris pembayaran (gabungan)
                  </button>
                )}
                <div className={`mt-3 flex justify-between rounded-xl px-3 py-2 text-sm font-extrabold ${totalOk ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
                  <span>Total pembayaran</span>
                  <span>{formatRp(total)}{totalOk ? "" : ` / ${formatRp(grandTotal)}`}</span>
                </div>
                <label className="mt-3 block text-sm font-bold text-slate-800" htmlFor={`payedit-reason-${transactionId}`}>
                  Alasan edit (wajib)
                </label>
                <textarea
                  id={`payedit-reason-${transactionId}`}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={2}
                  maxLength={300}
                  placeholder="Contoh: pelanggan ternyata bayar QRIS, bukan Tunai"
                  className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-[#1d4ed8] focus:ring-2 focus:ring-blue-500/20"
                />
                {error && <p className="mt-2 text-sm font-semibold text-rose-700">{error}</p>}
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setOpen(false)}
                    className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-extrabold text-slate-700 disabled:opacity-50"
                  >
                    Kembali
                  </button>
                  <button
                    type="button"
                    disabled={busy || !totalOk || reason.trim().length < 3 || legs.some((l) => !l.cashAccountId)}
                    onClick={() => void submit()}
                    className="rounded-xl bg-[#1d4ed8] px-4 py-3 text-sm font-extrabold text-white disabled:opacity-50"
                  >
                    {busy ? "Menyimpan…" : "Simpan Pembayaran"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
