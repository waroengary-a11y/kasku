"use client";

import { useState } from "react";
import { Check, CreditCard, Save } from "lucide-react";

const METHODS = ["Tunai", "QRIS", "Transfer Bank", "Kartu Debit"] as const;

export function PaymentMappingClient({
  accounts,
  initialMappings,
}: {
  accounts: Array<{ id: string; code: string; name: string }>;
  initialMappings: Record<string, string>;
}) {
  const [mappings, setMappings] = useState<Record<string, string>>(initialMappings);
  const [saved, setSaved] = useState(initialMappings);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function saveMappings() {
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/channel-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentAccountMappings: mappings, _expected: { paymentAccountMappings: saved } }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Gagal menyimpan pemetaan.");
      setSaved(mappings);
      setMessage("Pemetaan akun pembayaran berhasil disimpan.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Gagal menyimpan pemetaan.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="max-w-5xl mx-auto p-4 md:p-8 space-y-6">
      <div className="flex items-start gap-4">
        <div className="rounded-2xl bg-blue-50 p-3 text-blue-600"><CreditCard size={24} /></div>
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Pemetaan Pembayaran POS</h1>
          <p className="mt-1 text-sm text-slate-500">Tentukan akun Kas/Bank untuk setiap metode pembayaran di Kasir Dine In.</p>
        </div>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 md:p-6">
        <div className="mb-5 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-900">
          POS menentukan akun penerimaan secara otomatis. Tunai memakai akun laci saat shift dibuka; QRIS, transfer bank, dan kartu debit mengikuti pemetaan di bawah. Kasir tidak perlu memilih akun pada setiap transaksi.
        </div>

        {accounts.length === 0 ? (
          <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Belum ada akun Kas/Bank. Buat atau tandai akun sebagai Kas/Bank di menu Akun terlebih dahulu.</p>
        ) : (
          <div className="space-y-4">
            {METHODS.map((method) => (
              <label key={method} className="grid gap-2 border-b border-slate-100 pb-4 sm:grid-cols-[minmax(150px,1fr)_2fr] sm:items-center">
                <span className="font-semibold text-slate-700">{method === "Tunai" ? "Akun awal shift · Tunai" : method}</span>
                <select
                  value={mappings[method] ?? ""}
                  onChange={(event) => setMappings((current) => ({ ...current, [method]: event.target.value }))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800"
                >
                  <option value="">Pilih akun Kas/Bank</option>
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>{account.code} · {account.name}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}

        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
          <button
            type="button"
            onClick={saveMappings}
            disabled={saving || accounts.length === 0}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving ? <Check size={18} /> : <Save size={18} />}
            {saving ? "Menyimpan…" : "Simpan Pemetaan"}
          </button>
          {message && <span role="status" className="text-sm text-emerald-700">{message}</span>}
          {error && <span role="alert" className="text-sm text-rose-700">{error}</span>}
        </div>
      </section>
    </main>
  );
}
