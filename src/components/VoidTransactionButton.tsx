"use client";

import { useState } from "react";
import { Ban, X } from "lucide-react";

// Tombol Batalkan Transaksi yang sama di Beranda, Penjualan per
// Channel, dan detail tagihan (Pages mobile = APK, desktop konsisten).
// Alasan wajib; server menegakkan kasir sendiri shift aktif / Owner.
export function VoidTransactionButton({
  transactionId,
  transactionNo,
  grandTotal,
  onDone,
  compact = false,
}: {
  transactionId: string;
  transactionNo: string;
  grandTotal?: number;
  onDone?: () => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (reason.trim().length < 3) {
      setError("Alasan pembatalan wajib diisi.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/pos/transactions/${transactionId}/void`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal membatalkan transaksi.");
      setOpen(false);
      setReason("");
      alert(
        data.alreadyVoided
          ? `Transaksi ${transactionNo} sudah dibatalkan sebelumnya.`
          : `Transaksi ${transactionNo} dibatalkan. Stok dan kas/piutang sudah dikembalikan.`,
      );
      onDone?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal membatalkan transaksi.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label={`Batalkan transaksi ${transactionNo}`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
        className={
          compact
            ? "shrink-0 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-extrabold text-rose-700 hover:bg-rose-100"
            : "inline-flex h-[38px] items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3.5 text-sm font-semibold text-rose-700 hover:bg-rose-50"
        }
      >
        <Ban size={compact ? 14 : 16} />
        Batalkan Transaksi
      </button>
      {open && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
          onClick={() => !busy && setOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-5 sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900">
                  Batalkan Transaksi {transactionNo}?
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {typeof grandTotal === "number"
                    ? `Total Rp ${Math.round(grandTotal).toLocaleString("id-ID")}. `
                    : ""}
                  Stok dan kas/piutang dikembalikan, tercatat di log. Kasir hanya
                  transaksi sendiri pada shift aktif.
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
            <label className="block text-sm font-bold text-slate-800" htmlFor={`void-reason-${transactionId}`}>
              Alasan pembatalan (wajib)
            </label>
            <textarea
              id={`void-reason-${transactionId}`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={300}
              placeholder="Contoh: salah input menu / pelanggan batal"
              className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20"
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
                disabled={busy || reason.trim().length < 3}
                onClick={() => void submit()}
                className="rounded-xl bg-rose-600 px-4 py-3 text-sm font-extrabold text-white disabled:opacity-50"
              >
                {busy ? "Membatalkan…" : "Ya, Batalkan"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
