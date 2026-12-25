"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { CurrencyInput } from "@/components/CurrencyInput";
import { NoShiftCashNotice } from "@/components/ShiftCashAccountField";
import {
  DocumentMetaFields,
  NumberingGear,
  initialMetaState,
  saveDocumentMeta,
  type MetaOptions,
} from "@/components/DocumentMetaFields";
import type { DocumentMeta } from "@/lib/document-meta-core";
import { BUAT_BIAYA_KEY, type BuatBiayaPrefill } from "@/components/DocumentDetailKledo";

interface ContactOpt {
  id: string;
  name: string;
}

interface AccountOpt {
  id: string;
  code: string;
  name: string;
}

interface CashOpt {
  id: string;
  name: string;
  balance: number;
}

interface ItemLine {
  accountId: string;
  description: string;
  amount: string;
  tag?: string;
}

const money = (v: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(v || 0);

export function ExpenseFormClient({
  mode,
  expenseId,
  initialNo,
  initialContactId,
  initialTransDate,
  initialDueDate,
  initialItems,
  initialReference = "",
  initialTag = "",
  documentTags = [],
  initialMeta,
  metaOptions = { warehouses: [], salespersons: [] },
  contacts,
  expenseAccounts,
  cashAccounts,
  isOwner,
  shiftCashAccount,
  onCancel,
}: {
  mode: "create" | "edit";
  expenseId?: string;
  initialNo: string;
  initialContactId: string;
  initialTransDate: string;
  initialDueDate: string;
  initialItems?: ItemLine[];
  initialReference?: string;
  initialTag?: string;
  documentTags?: string[];
  initialMeta?: Partial<DocumentMeta> | null;
  metaOptions?: MetaOptions;
  contacts: ContactOpt[];
  expenseAccounts: AccountOpt[];
  cashAccounts: CashOpt[];
  isOwner: boolean;
  // Akun kas shift OPEN milik kasir ini; null = belum buka shift (bayar
  // sekarang diblokir, hanya bisa bayar nanti). Owner tetap memilih manual.
  shiftCashAccount: { id: string; name: string } | null;
  onCancel?: () => void;
}) {
  const router = useRouter();
  const [contactId, setContactId] = useState(initialContactId);
  const [transDate, setTransDate] = useState(initialTransDate);
  const [dueDate, setDueDate] = useState(initialDueDate);
  const [ownerPayFromAccountId, setOwnerPayFromAccountId] = useState("");
  // Kasir tidak memilih akun kas: hanya bayar nanti, atau bayar sekarang
  // otomatis dari akun kas shift aktif.
  const [cashierPayNow, setCashierPayNow] = useState(false);
  const payFromAccountId = isOwner
    ? ownerPayFromAccountId
    : cashierPayNow && shiftCashAccount
      ? shiftCashAccount.id
      : "";
  const [meta, setMeta] = useState(() => initialMetaState(initialMeta));
  const [reference, setReference] = useState(initialReference);
  const [tag, setTag] = useState(initialTag);
  const [submitIntent, setSubmitIntent] = useState<"view" | "new">("view");
  const [savedNotice, setSavedNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [items, setItems] = useState<ItemLine[]>(
    initialItems && initialItems.length > 0
      ? initialItems.map((it, idx) => ({ ...it, tag: it.tag ?? initialMeta?.itemTags?.[idx] ?? "" }))
      : [{ accountId: expenseAccounts[0]?.id || "", description: "", amount: "0" }]
  );

  const grandTotal = items.reduce((s, it) => s + (Number(it.amount) || 0), 0);

  // Buat Biaya dari detail tagihan: prefill sekali pakai dari
  // sessionStorage (kontak, referensi nomor dokumen, baris item).
  useEffect(() => {
    if (mode !== "create") return;
    try {
      const raw = sessionStorage.getItem(BUAT_BIAYA_KEY);
      if (!raw) return;
      sessionStorage.removeItem(BUAT_BIAYA_KEY);
      const prefill = JSON.parse(raw) as BuatBiayaPrefill;
      if (prefill.contactId) setContactId(prefill.contactId);
      if (prefill.reference) setReference(prefill.reference);
      if (prefill.tag) setTag(prefill.tag);
      if (prefill.items?.length) {
        setItems(
          prefill.items.map((it) => ({
            accountId: expenseAccounts[0]?.id || "",
            description: it.description || "",
            amount: String(Math.round(it.amount) || 0),
          })),
        );
      }
    } catch {
      // Prefill rusak: form tetap terbuka kosong.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      const payload = {
        contactId: contactId || null,
        transDate,
        reference,
        tag,
        dueDate: payFromAccountId ? null : dueDate || null,
        payFromAccountId: payFromAccountId || null,
        items: items
          .filter((it) => Number(it.amount) > 0)
          .map((it) => ({
            accountId: it.accountId,
            description: it.description || "Biaya operasional",
            amount: Number(it.amount),
          })),
      };

      const res = await fetch(
        mode === "edit" ? `/api/expenses/${expenseId}` : "/api/expenses",
        {
          method: mode === "edit" ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Gagal menyimpan biaya.");
        return;
      }
      const savedId = mode === "edit" ? expenseId : data.expense?.id;
      if (savedId) {
        const metaError = await saveDocumentMeta(
          "biaya",
          savedId,
          meta,
          metaOptions,
          items.filter((it) => Number(it.amount) > 0).map((it) => it.tag || ""),
        );
        if (metaError) {
          setError(`Biaya tersimpan, tetapi meta dokumen gagal: ${metaError}`);
          return;
        }
      }
      if (mode === "create" && submitIntent === "new") {
        setSavedNotice(`Biaya ${data.expense?.expenseNo || ""} tersimpan. Silakan catat biaya berikutnya.`);
        setContactId("");
        setReference("");
        setTag("");
        setItems([{ accountId: expenseAccounts[0]?.id || "", description: "", amount: "0" }]);
        router.refresh();
        return;
      }
      const targetId = mode === "edit" ? expenseId : data.expense?.id;
      router.push(targetId ? `/biaya/${targetId}` : "/biaya");
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-[32px] font-bold leading-tight text-slate-900">
          {mode === "edit" ? `Edit Biaya ${initialNo}` : "Catat Biaya Baru"}
        </h1>
        {onCancel ? (
          <button type="button" onClick={onCancel} className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-700 hover:bg-slate-50 lg:hidden">Kembali</button>
        ) : (
          <Link prefetch={false} href={mode === "edit" && expenseId ? `/biaya/${expenseId}` : "/biaya"} className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-700 hover:bg-slate-50 lg:hidden">Kembali</Link>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">
          {error}
        </div>
      )}

      {savedNotice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-700">{savedNotice}</div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Kontak (Opsional)
            </label>
            <select
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            >
              <option value="">— Tanpa Kontak —</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nomor</label>
            <div className="flex gap-2">
              <input
                disabled
                value={initialNo}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-slate-50 text-slate-600 font-mono"
              />
              <NumberingGear docType="EXP" label="Biaya" defaultPrefix="EXP-" />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              <span className="text-red-500">*</span> Tgl. Transaksi
            </label>
            <input
              type="date"
              required
              value={transDate}
              onChange={(e) => setTransDate(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Bayar Dari (Opsional)
            </label>
            {isOwner ? (
              <select
                value={ownerPayFromAccountId}
                onChange={(e) => setOwnerPayFromAccountId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="">— Bayar Nanti (Utang Biaya) —</option>
                {cashAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({money(a.balance)})
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={cashierPayNow && shiftCashAccount ? "shift" : ""}
                onChange={(e) => setCashierPayNow(e.target.value === "shift")}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="">— Bayar Nanti (Utang Biaya) —</option>
                {shiftCashAccount && (
                  <option value="shift">
                    Bayar Sekarang — {shiftCashAccount.name} (kas shift aktif)
                  </option>
                )}
              </select>
            )}
          </div>
          {!payFromAccountId && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tgl. Jatuh Tempo
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
          )}
        </div>

        {!isOwner && !shiftCashAccount && (
          <NoShiftCashNotice action="membayar biaya ini sekarang secara tunai (simpan sebagai utang biaya tetap bisa)" />
        )}


        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Referensi</label>
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Nomor referensi / PO"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Tag</label>
            <input
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder="Tag dokumen"
              list="document-tag-options"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
            <datalist id="document-tag-options">
              {documentTags.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
        </div>

                <DocumentMetaFields
          meta={meta}
          onChange={setMeta}
          options={metaOptions}
          contactLabel="Penerima"
          showWarehouse={false}
          showSalesperson={false}
        />

{/* Mobile Stacked Expense Cards */}
        <div className="block lg:hidden space-y-3">
          {items.map((it, idx) => (
            <div
              key={idx}
              className="bg-slate-50/80 border border-slate-200 rounded-2xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">
                  Biaya #{idx + 1}
                </span>
                {items.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setItems(items.filter((_, i) => i !== idx))}
                    className="text-rose-500 hover:text-rose-700 p-1 rounded-lg hover:bg-rose-50"
                    aria-label="Hapus item"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Akun Biaya</label>
                <select
                  value={it.accountId}
                  onChange={(e) => {
                    const next = [...items];
                    next[idx].accountId = e.target.value;
                    setItems(next);
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                >
                  {expenseAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Deskripsi</label>
                <input
                  value={it.description}
                  onChange={(e) => {
                    const next = [...items];
                    next[idx].description = e.target.value;
                    setItems(next);
                  }}
                  placeholder="Keterangan biaya"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tag Peritem</label>
                <input
                  value={it.tag || ""}
                  onChange={(e) => {
                    const next = [...items];
                    next[idx].tag = e.target.value;
                    setItems(next);
                  }}
                  placeholder="Tag item"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-blue-700 mb-1">Jumlah</label>
                <CurrencyInput
                  value={it.amount}
                  onValueChange={(v) => {
                    const next = [...items];
                    next[idx].amount = v;
                    setItems(next);
                  }}
                  className="w-full px-3 py-2 border border-blue-300 rounded-xl text-sm text-right bg-blue-50 font-bold text-slate-900"
                />
              </div>
            </div>
          ))}
        </div>

        {/* Desktop Expense Items Table */}
        <div className="hidden lg:block overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-3 py-3 w-72">Akun Biaya</th>
                <th className="px-3 py-3">Deskripsi</th>
                <th className="px-3 py-3 w-40">Tag Peritem</th>
                <th className="px-3 py-3 w-48 text-right">Jumlah</th>
                <th className="px-2 py-3 w-10"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((it, idx) => (
                <tr key={idx}>
                  <td className="p-2">
                    <select
                      value={it.accountId}
                      onChange={(e) => {
                        const next = [...items];
                        next[idx].accountId = e.target.value;
                        setItems(next);
                      }}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs bg-white"
                    >
                      {expenseAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="p-2">
                    <input
                      value={it.description}
                      onChange={(e) => {
                        const next = [...items];
                        next[idx].description = e.target.value;
                        setItems(next);
                      }}
                      placeholder="Keterangan biaya"
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs"
                    />
                  </td>
                  <td className="p-2">
                    <input
                      value={it.tag || ""}
                      onChange={(e) => {
                        const next = [...items];
                        next[idx].tag = e.target.value;
                        setItems(next);
                      }}
                      placeholder="Tag item"
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs"
                    />
                  </td>
                  <td className="p-2">
                    <CurrencyInput
                      value={it.amount}
                      onValueChange={(v) => {
                        const next = [...items];
                        next[idx].amount = v;
                        setItems(next);
                      }}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs text-right"
                    />
                  </td>
                  <td className="p-2 text-center">
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setItems(items.filter((_, i) => i !== idx))}
                        className="text-red-400 hover:text-red-600 p-1"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <button
          type="button"
          onClick={() =>
            setItems([
              ...items,
              { accountId: expenseAccounts[0]?.id || "", description: "", amount: "0" },
            ])
          }
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Plus className="w-3.5 h-3.5" />
          Tambah baris
        </button>

        <div className="flex justify-end pt-4 border-t border-slate-100">
          <div className="w-full max-w-sm space-y-2 text-sm">
            <div className="flex justify-between py-2 border-b border-slate-200 text-base font-bold text-slate-900">
              <span>{payFromAccountId ? "Total Dibayar" : "Total Utang Biaya"}</span>
              <span>{money(grandTotal)}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 rounded-xl bg-blue-600 px-4 py-3">
          {mode === "create" && (
            <button
              type="submit"
              disabled={saving || grandTotal <= 0}
              onClick={() => setSubmitIntent("new")}
              className="rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50"
            >
              Simpan &amp; Tambah Baru
            </button>
          )}
          <button
            type="submit"
            disabled={saving || grandTotal <= 0}
            onClick={() => setSubmitIntent("view")}
            className="rounded-lg bg-blue-800 px-6 py-2.5 text-sm font-semibold text-white hover:bg-blue-900 disabled:opacity-50"
          >
            {saving ? "Menyimpan..." : mode === "edit" ? "Simpan Perubahan" : "Simpan & Lihat"}
          </button>
        </div>
      </div>
    </form>
  );
}
