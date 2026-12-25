"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { CurrencyInput } from "@/components/CurrencyInput";
import type { ProductUnitConversion } from "@/lib/channel-settings";
import {
  InvoiceSummaryExtras,
  computeExtrasTotals,
  type SummaryExtrasState,
} from "@/components/InvoiceSummaryExtras";
import { NoShiftCashNotice } from "@/components/ShiftCashAccountField";
import {
  DocumentMetaFields,
  NumberingGear,
  initialMetaState,
  saveDocumentMeta,
  type MetaOptions,
} from "@/components/DocumentMetaFields";
import type { DocumentMeta } from "@/lib/document-meta-core";

interface ContactOpt {
  id: string;
  name: string;
}

interface ProductOpt {
  id: string;
  sku: string;
  name: string;
  unit: string;
  buyPrice: number;
}

interface TermOpt {
  id: string;
  name: string;
  days: number;
}

interface TaxOpt {
  id: string;
  name: string;
  rate: number;
}

interface LineItem {
  productId: string;
  description: string;
  qty: string;
  unit: string;
  unitCost: string;
  taxRate: string;
  tag?: string;
  lineTotalOverride?: string;
}

const money = (v: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(v || 0);

function addDays(dateStr: string, days: number) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function BillFormClient({
  mode,
  billId,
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
  initialExtras,
  contacts,
  products,
  terms,
  taxes = [],
  unitConversions = {},
  isOwner,
  shiftCashAccount,
  onCancel,
}: {
  mode: "create" | "edit";
  billId?: string;
  initialNo: string;
  initialContactId: string;
  initialTransDate: string;
  initialDueDate: string;
  initialItems?: LineItem[];
  initialReference?: string;
  initialTag?: string;
  documentTags?: string[];
  initialMeta?: Partial<DocumentMeta> | null;
  metaOptions?: MetaOptions;
  initialExtras?: Partial<SummaryExtrasState>;
  contacts: ContactOpt[];
  products: ProductOpt[];
  terms: TermOpt[];
  taxes: TaxOpt[];
  unitConversions?: Record<string, ProductUnitConversion>;
  isOwner: boolean;
  // Akun kas shift OPEN milik kasir ini; null = belum buka shift. Form ini
  // tidak punya pemilih akun kas: uang muka kasir tidak diisi di sini,
  // pembayaran tunai dicatat di detail tagihan dari akun kas shift aktif.
  shiftCashAccount: { id: string; name: string } | null;
  onCancel?: () => void;
}) {
  const router = useRouter();
  const [contactId, setContactId] = useState(initialContactId || "");
  const [transDate, setTransDate] = useState(initialTransDate);
  const [dueDate, setDueDate] = useState(initialDueDate);
  const [selectedTermId, setSelectedTermId] = useState(terms[0]?.id || "");
  const [meta, setMeta] = useState(() => initialMetaState(initialMeta));
  const [reference, setReference] = useState(initialReference);
  const [tag, setTag] = useState(initialTag);
  const [submitIntent, setSubmitIntent] = useState<"view" | "new">("view");
  const [savedNotice, setSavedNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [extras, setExtras] = useState<SummaryExtrasState>({
    extraDiscountType: initialExtras?.extraDiscountType || "rp",
    extraDiscountValue: initialExtras?.extraDiscountValue || "0",
    shippingFee: initialExtras?.shippingFee || "0",
    transactionFee: initialExtras?.transactionFee || "0",
    withholdings: initialExtras?.withholdings || [],
    downPayment: initialExtras?.downPayment || "0",
  });

  const [items, setItems] = useState<LineItem[]>(
    initialItems && initialItems.length > 0
      ? initialItems.map((it, idx) => ({
          ...it,
          tag: it.tag ?? initialMeta?.itemTags?.[idx] ?? "",
          lineTotalOverride: undefined,
        }))
      : [{ productId: "", description: "", qty: "1", unit: "pcs", unitCost: "0", taxRate: "0" }]
  );

  function handleTermChange(termId: string) {
    setSelectedTermId(termId);
    const t = terms.find((x) => x.id === termId);
    if (t && transDate) setDueDate(addDays(transDate, t.days));
  }

  function updateItem(idx: number, field: keyof LineItem, val: string) {
    const next = [...items];
    next[idx] = { ...next[idx], [field]: val };
    if (field === "productId") {
      const p = products.find((x) => x.id === val);
      if (p) {
        const conv = unitConversions[p.id];
        next[idx].description = p.name;
        next[idx].unit = conv?.purchaseUnit || p.unit || "pcs";
        next[idx].unitCost = String(p.buyPrice);
        next[idx].lineTotalOverride = undefined;
      }
    }
    // Ketika qty, unitCost, atau pajak berubah → reset override
    if (field === "qty" || field === "unitCost" || field === "taxRate") {
      next[idx].lineTotalOverride = undefined;
    }
    // Ketika lineTotalOverride diketik → hitung mundur unitCost
    if (field === "lineTotalOverride") {
      const totalRaw = Number(val) || 0;
      const qty = Number(next[idx].qty) || 1;
      const taxRate = Number(next[idx].taxRate) || 0;
      if (totalRaw > 0) {
        const net = totalRaw / (1 + taxRate / 100);
        const unitCost = net / qty;
        next[idx].unitCost = String(Math.round(unitCost));
      } else {
        next[idx].unitCost = "0";
      }
    }
    setItems(next);
  }

  const lineComputations = items.map((it) => {
    const qty = Number(it.qty) || 0;
    const cost = Number(it.unitCost) || 0;
    const net = qty * cost;
    const tax = net * ((Number(it.taxRate) || 0) / 100);
    const computedTotal = net + tax;
    const total =
      it.lineTotalOverride !== undefined ? Number(it.lineTotalOverride) || 0 : computedTotal;
    return { net, tax, total, computedTotal };
  });

  const subtotal = lineComputations.reduce((s, c) => s + c.net, 0);
  const taxTotal = lineComputations.reduce((s, c) => s + c.tax, 0);
  const extrasTotals = computeExtrasTotals(subtotal, taxTotal, extras);
  const grandTotal = extrasTotals.total;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      if (!contactId) {
        setError("Pilih supplier terlebih dahulu.");
        return;
      }
      const payload = {
        contactId,
        transDate,
        dueDate,
        reference,
        tag,
        extraDiscount: extrasTotals.extraDiscount,
        shippingFee: extrasTotals.shipping,
        transactionFee: extrasTotals.txFee,
        withholding: extrasTotals.withholding,
        // Kasir buat baru: uang muka selalu 0 di sini (field-nya disembunyikan);
        // pembayaran tunai dicatat sesudah simpan, di detail tagihan, otomatis
        // dari akun kas shift aktif. Edit: server mempertahankan paidAmount lama.
        downPayment: isOwner || mode === "edit" ? extrasTotals.downPayment : 0,
        items: items.map((it) => ({
          productId: it.productId || null,
          description:
            it.description || products.find((p) => p.id === it.productId)?.name || "Item Pembelian",
          qty: Number(it.qty) || 1,
          unit: it.unit || "",
          unitCost: Number(it.unitCost) || 0,
          taxRate: Number(it.taxRate) || 0,
        })),
      };

      const res = await fetch(
        mode === "edit" ? `/api/purchases/invoices/${billId}` : "/api/purchases/invoices",
        {
          method: mode === "edit" ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Gagal menyimpan tagihan pembelian.");
        return;
      }
      const savedId = mode === "edit" ? billId : data.invoice?.id;
      if (savedId) {
        const metaError = await saveDocumentMeta(
          "pembelian",
          savedId,
          meta,
          metaOptions,
          items.map((it) => it.tag || ""),
        );
        if (metaError) {
          setError(`Tagihan tersimpan, tetapi meta dokumen gagal: ${metaError}`);
          return;
        }
      }
      if (mode === "create" && submitIntent === "new") {
        setSavedNotice(`Tagihan pembelian ${data.invoice?.billNo || ""} tersimpan. Silakan buat tagihan berikutnya.`);
        setContactId("");
        setReference("");
        setTag("");
        setItems([{ productId: "", description: "", qty: "1", unit: "pcs", unitCost: "0", taxRate: "0" }]);
        router.refresh();
        return;
      }
      const targetId = mode === "edit" ? billId : data.invoice?.id;
      router.push(targetId ? `/pembelian/${targetId}` : "/pembelian");
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-[32px] font-bold leading-tight text-slate-900">
          {mode === "edit" ? `Edit Tagihan Pembelian ${initialNo}` : "Tambah Tagihan Pembelian"}
        </h1>
        {onCancel ? (
          <button type="button" onClick={onCancel} className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-700 hover:bg-slate-50 lg:hidden">Kembali</button>
        ) : (
          <Link prefetch={false} href={mode === "edit" && billId ? `/pembelian/${billId}` : "/pembelian"} className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-700 hover:bg-slate-50 lg:hidden">Kembali</Link>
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
              <span className="text-red-500">*</span> Supplier / Vendor
            </label>
            <select
              required
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            >
              <option value="">— Pilih Supplier —</option>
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
              <NumberingGear docType="BILL" label="Tagihan Pembelian" defaultPrefix="BILL-" />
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
            <label className="block text-xs font-medium text-slate-700 mb-1">Tgl. Jatuh Tempo</label>
            <input
              type="date"
              required
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Termin</label>
            <select
              value={selectedTermId}
              onChange={(e) => handleTermChange(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            >
              {terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        </div>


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
          contactLabel="Vendor"
          showSalesperson={false}
        />

        {/* Mobile Stacked Item Cards */}
        <div className="block lg:hidden space-y-3">
          {items.map((it, idx) => (
            <div
              key={idx}
              className="bg-slate-50/80 border border-slate-200 rounded-2xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">
                  Item #{idx + 1}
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
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Produk</label>
                <select
                  value={it.productId}
                  onChange={(e) => updateItem(idx, "productId", e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                >
                  <option value="">Pilih Produk</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Deskripsi</label>
                <input
                  value={it.description}
                  onChange={(e) => updateItem(idx, "description", e.target.value)}
                  placeholder="Deskripsi item"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tag Peritem</label>
                <input
                  value={it.tag || ""}
                  onChange={(e) => updateItem(idx, "tag", e.target.value)}
                  placeholder="Tag item"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Kuantitas</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={it.qty}
                    onChange={(e) => updateItem(idx, "qty", e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white text-right"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Satuan</label>
                  <input
                    value={it.unit}
                    onChange={(e) => updateItem(idx, "unit", e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Harga Beli</label>
                  <CurrencyInput
                    value={it.unitCost}
                    onValueChange={(v) => updateItem(idx, "unitCost", v)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white text-right"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Masuk Stok</label>
                  <div className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-slate-50 text-right font-medium text-slate-700">
                    {(() => {
                      const conv = unitConversions[it.productId];
                      const p = products.find((x) => x.id === it.productId);
                      const q = Number(it.qty) || 0;
                      if (q <= 0) return "—";
                      if (conv && p && conv.conversionFactor > 0) {
                        return `+${(q * conv.conversionFactor).toLocaleString("id-ID")} ${p.unit || conv.stockUnit?.trim() || ""}`.trim();
                      }
                      return `+${q.toLocaleString("id-ID")} ${it.unit || p?.unit || ""}`.trim();
                    })()}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-blue-700 mb-1">Jumlah</label>
                <CurrencyInput
                  value={
                    it.lineTotalOverride !== undefined
                      ? it.lineTotalOverride
                      : String(Math.round(lineComputations[idx].total))
                  }
                  onValueChange={(v) => updateItem(idx, "lineTotalOverride", v)}
                  className="w-full px-3 py-2 border border-blue-300 rounded-xl text-sm text-right bg-blue-50 font-bold text-slate-900"
                />
              </div>
            </div>
          ))}
        </div>

        {/* Desktop Items Table */}
        <div className="hidden lg:block overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-3 py-3 w-48">Produk</th>
                <th className="px-3 py-3">Deskripsi</th>
                <th className="px-3 py-3 w-20 text-right">Kuantitas</th>
                <th className="px-3 py-3 w-24">Satuan</th>
                <th className="px-3 py-3 w-28 text-right">Masuk Stok</th>
                <th className="px-3 py-3 w-36 text-right">Harga Beli</th>
                <th className="px-3 py-3 w-28">Pajak</th>
                <th className="px-3 py-3 w-28">Tag Peritem</th>
                <th className="px-3 py-3 w-36 text-right">Jumlah</th>
                <th className="px-2 py-3 w-10"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((it, idx) => (
                <tr key={idx}>
                  <td className="p-2">
                    <select
                      value={it.productId}
                      onChange={(e) => updateItem(idx, "productId", e.target.value)}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    >
                      <option value="">Pilih Produk</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="p-2">
                    <input
                      value={it.description}
                      onChange={(e) => updateItem(idx, "description", e.target.value)}
                      placeholder="Deskripsi item"
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs"
                    />
                  </td>
                  <td className="p-2">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={it.qty}
                      onChange={(e) => updateItem(idx, "qty", e.target.value)}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs text-right"
                    />
                  </td>
                  <td className="p-2">
                    <input
                      value={it.unit}
                      onChange={(e) => updateItem(idx, "unit", e.target.value)}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs"
                    />
                  </td>
                  <td className="p-2 text-right text-xs font-medium text-slate-700 whitespace-nowrap">
                    {(() => {
                      const conv = unitConversions[it.productId];
                      const p = products.find((x) => x.id === it.productId);
                      const q = Number(it.qty) || 0;
                      if (q <= 0) return "—";
                      if (conv && p && conv.conversionFactor > 0) {
                        return `+${(q * conv.conversionFactor).toLocaleString("id-ID")} ${p.unit || conv.stockUnit?.trim() || ""}`.trim();
                      }
                      return `+${q.toLocaleString("id-ID")} ${it.unit || p?.unit || ""}`.trim();
                    })()}
                  </td>
                  <td className="p-2">
                    <CurrencyInput
                      value={it.unitCost}
                      onValueChange={(v) => updateItem(idx, "unitCost", v)}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs text-right"
                    />
                  </td>
                  <td className="p-2">
                    <select
                      value={it.taxRate}
                      onChange={(e) => updateItem(idx, "taxRate", e.target.value)}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                    >
                      <option value="0">0%</option>
                      {taxes.map((tx) => (
                        <option key={tx.id} value={String(tx.rate)}>
                          {tx.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="p-2">
                    <input
                      value={it.tag || ""}
                      onChange={(e) => updateItem(idx, "tag", e.target.value)}
                      placeholder="Tag item"
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs"
                    />
                  </td>
                  <td className="p-2 text-right font-medium text-slate-900 text-xs">
                    <CurrencyInput
                      value={
                        it.lineTotalOverride !== undefined
                          ? it.lineTotalOverride
                          : String(Math.round(lineComputations[idx].total))
                      }
                      onValueChange={(v) => updateItem(idx, "lineTotalOverride", v)}
                      className="w-full px-2 py-1.5 border border-blue-300 rounded-lg text-xs text-right bg-blue-50 font-semibold"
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
              { productId: "", description: "", qty: "1", unit: "pcs", unitCost: "0", taxRate: "0", lineTotalOverride: "" },
            ])
          }
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Plus className="w-3.5 h-3.5" />
          Tambah baris
        </button>

        <div className="flex justify-end pt-4 border-t border-slate-100">
          <div className="w-full max-w-md">
            <InvoiceSummaryExtras
              subtotal={subtotal}
              taxTotal={taxTotal}
              state={extras}
              onChange={setExtras}
              allowDownPayment={isOwner}
            />
            {!isOwner && mode === "create" && (
              shiftCashAccount ? (
                <p className="mt-3 rounded-lg border border-blue-100 bg-blue-50 p-3 text-xs leading-5 text-blue-800">
                  Pembayaran tunai pembelian untuk kasir dicatat setelah tagihan disimpan,
                  lewat &ldquo;Kirim pembayaran&rdquo; di detail tagihan — otomatis dari{" "}
                  <strong>{shiftCashAccount.name}</strong> (akun kas shift aktif), tanpa
                  memilih akun kas lain.
                </p>
              ) : (
                <div className="mt-3">
                  <NoShiftCashNotice action="membayar pembelian ini secara tunai (tagihan tetap bisa disimpan sebagai utang)" />
                </div>
              )
            )}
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
