"use client";

// Form dokumen alur pola Kledo: kontak + Email, Tanggal, Termin,
// tanggal kedua (Berlaku Sampai/Tgl. Pengiriman), Nomor + gear
// penomoran, Referensi, Tag, Gudang, Salesperson, tabel item
// (Produk/Deskripsi/Qty/Satuan/Harga/Diskon/Pajak/Tag Peritem/
// Jumlah), accordion Pesan/Attachment/Info Pengiriman, ringkasan,
// footer Batal + split Simpan & Buat Baru / Simpan & Lihat.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ChevronDown, Plus, Settings, Trash2 } from "lucide-react";
import { FLOW_CONFIG, computeFlowItems, type FlowKind } from "@/lib/document-flow-core";
import type { FlowDocDetail } from "@/lib/document-flow-core";

export interface FlowFormOptions {
  initialNo: string;
  contacts: Array<{ id: string; name: string; email: string | null }>;
  products: Array<{ id: string; sku: string; name: string; unit: string; price: number }>;
  terms: Array<{ id: string; name: string; days: number }>;
  taxes: Array<{ id: string; name: string; rate: number }>;
  warehouses: Array<{ id: string; code: string; name: string; isDefault: boolean }>;
  salespersons: Array<{ id: string; name: string }>;
  documentTags: string[];
}

interface ItemRow {
  productId: string;
  description: string;
  qty: string;
  unit: string;
  unitPrice: string;
  discountPct: string;
  taxRate: string;
  tag: string;
}

const emptyItem = (): ItemRow => ({
  productId: "",
  description: "",
  qty: "1",
  unit: "pcs",
  unitPrice: "0",
  discountPct: "0",
  taxRate: "0",
  tag: "",
});

const fmtNum = (v: number) => Math.round(v || 0).toLocaleString("id-ID");
const inputCls = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
const labelCls = "mb-1 block text-xs font-medium text-slate-700";

export function DocumentFlowFormClient({
  kind,
  mode,
  doc,
  options,
  initialTransDate,
}: {
  kind: FlowKind;
  mode: "create" | "edit";
  doc?: FlowDocDetail | null;
  options: FlowFormOptions;
  initialTransDate: string;
}) {
  const cfg = FLOW_CONFIG[kind];
  const router = useRouter();
  const [contactId, setContactId] = useState(doc?.contactId ?? "");
  const [email, setEmail] = useState(doc?.email ?? "");
  const [transDate, setTransDate] = useState(doc?.transDate.slice(0, 10) ?? initialTransDate);
  const [dueDate, setDueDate] = useState(doc?.dueDate?.slice(0, 10) ?? "");
  const [deliveryDate, setDeliveryDate] = useState(doc?.deliveryDate?.slice(0, 10) ?? "");
  const [expiryDate, setExpiryDate] = useState(doc?.expiryDate?.slice(0, 10) ?? "");
  const [termId, setTermId] = useState("");
  const [reference, setReference] = useState(doc?.reference ?? "");
  const [tag, setTag] = useState(doc?.tag ?? "");
  const [warehouseId, setWarehouseId] = useState(
    doc?.warehouseId ?? options.warehouses.find((w) => w.isDefault)?.id ?? "",
  );
  const [salespersonId, setSalespersonId] = useState(doc?.salespersonId ?? "");
  const [notes, setNotes] = useState(doc?.notes ?? "");
  const [termsText, setTermsText] = useState(doc?.terms ?? "");
  const [shippingAddress, setShippingAddress] = useState(doc?.shippingAddress ?? "");
  const [shippingCourier, setShippingCourier] = useState(doc?.shippingCourier ?? "");
  const [shippingFee, setShippingFee] = useState(String(doc?.shippingFee ?? 0));
  const [paidAmount, setPaidAmount] = useState(String(doc?.paidAmount ?? 0));
  const [items, setItems] = useState<ItemRow[]>(
    doc?.items.length
      ? doc.items.map((i) => ({
          productId: i.productId ?? "",
          description: i.description,
          qty: String(i.qty),
          unit: i.unit,
          unitPrice: String(i.unitPrice),
          discountPct: String(i.discountPct),
          taxRate: String(i.taxRate),
          tag: i.tag ?? "",
        }))
      : [emptyItem()],
  );
  const [openSection, setOpenSection] = useState<string | null>(null);
  const [gearOpen, setGearOpen] = useState(false);
  const [prefix, setPrefix] = useState("");
  const [padding, setPadding] = useState("4");
  const [gearBusy, setGearBusy] = useState(false);
  const [gearMessage, setGearMessage] = useState("");
  const [attachment, setAttachment] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [savedNotice, setSavedNotice] = useState("");

  const totals = useMemo(() => {
    const computed = computeFlowItems(
      items.map((i) => ({
        productId: i.productId || null,
        description: i.description,
        qty: Number(i.qty) || 0,
        unit: i.unit,
        unitPrice: Number(i.unitPrice) || 0,
        discountPct: Number(i.discountPct) || 0,
        taxRate: Number(i.taxRate) || 0,
        tag: i.tag,
      })),
    );
    const fee = Math.max(0, Number(shippingFee) || 0);
    return { ...computed, grandTotal: computed.subtotal + computed.taxTotal + fee };
  }, [items, shippingFee]);

  function updateItem(idx: number, field: keyof ItemRow, value: string) {
    setItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const next = { ...item, [field]: value };
        if (field === "productId") {
          const product = options.products.find((p) => p.id === value);
          if (product) {
            next.description = product.name;
            next.unit = product.unit;
            next.unitPrice = String(product.price);
          }
        }
        return next;
      }),
    );
  }

  function handleContact(id: string) {
    setContactId(id);
    const contact = options.contacts.find((c) => c.id === id);
    if (contact?.email) setEmail(contact.email);
  }

  function handleTerm(id: string) {
    setTermId(id);
    const term = options.terms.find((t) => t.id === id);
    if (term && transDate) {
      const d = new Date(`${transDate}T00:00:00`);
      d.setDate(d.getDate() + term.days);
      setDueDate(d.toISOString().slice(0, 10));
    }
  }

  async function saveNumbering() {
    if (!prefix.trim()) {
      setGearMessage("Awalan nomor wajib diisi.");
      return;
    }
    setGearBusy(true);
    setGearMessage("");
    try {
      const res = await fetch("/api/documents/numbering", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, prefix: prefix.trim(), padding: Number(padding) || 4 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal menyimpan penomoran.");
      setGearMessage(`Penomoran disimpan. Nomor berikutnya: ${data.nextNo}`);
    } catch (e) {
      setGearMessage(e instanceof Error ? e.message : "Gagal menyimpan penomoran.");
    } finally {
      setGearBusy(false);
    }
  }

  async function save(after: "new" | "view") {
    setSaving(true);
    setError("");
    setSavedNotice("");
    try {
      const warehouse = options.warehouses.find((w) => w.id === warehouseId);
      const salesperson = options.salespersons.find((s) => s.id === salespersonId);
      const payload = {
        contactId,
        transDate,
        dueDate: dueDate || null,
        deliveryDate: deliveryDate || null,
        expiryDate: expiryDate || null,
        reference,
        tag,
        email,
        warehouseId: warehouseId || null,
        warehouseName: warehouse?.name ?? null,
        salespersonId: salespersonId || null,
        salespersonName: salesperson?.name ?? null,
        shippingAddress,
        shippingCourier,
        shippingFee: Number(shippingFee) || 0,
        paidAmount: kind === "pemesanan" ? Number(paidAmount) || 0 : 0,
        notes,
        terms: termsText,
        items: items.map((i) => ({
          productId: i.productId || null,
          description: i.description,
          qty: Number(i.qty) || 0,
          unit: i.unit,
          unitPrice: Number(i.unitPrice) || 0,
          discountPct: Number(i.discountPct) || 0,
          taxRate: Number(i.taxRate) || 0,
          tag: i.tag || null,
        })),
      };
      const res = await fetch(
        mode === "edit" && doc ? `/api/documents/${kind}/${doc.id}` : `/api/documents/${kind}`,
        {
          method: mode === "edit" ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal menyimpan dokumen.");
      const savedId = data.doc?.id as string | undefined;
      if (attachment && savedId) {
        const form = new FormData();
        form.set("attachment", attachment);
        const up = await fetch(`/api/documents/${kind}/${savedId}/attachment`, {
          method: "POST",
          body: form,
        });
        const upData = await up.json().catch(() => ({}));
        if (!up.ok) {
          throw new Error(
            `Dokumen ${data.doc?.docNo ?? ""} tersimpan, tetapi lampiran gagal: ${upData.error || "unggah gagal."}`,
          );
        }
      }
      if (after === "new" && mode === "create") {
        setSavedNotice(`${cfg.docLabel} ${data.doc?.docNo ?? ""} tersimpan. Silakan buat berikutnya.`);
        setItems([emptyItem()]);
        setReference("");
        setAttachment(null);
        router.refresh();
      } else {
        router.push(savedId ? `${cfg.basePath}/${savedId}` : cfg.basePath);
        router.refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan dokumen.");
    } finally {
      setSaving(false);
    }
  }

  const secondDateField =
    kind === "penawaran"
      ? { label: "Berlaku Sampai", value: expiryDate, set: setExpiryDate }
      : kind === "pengiriman" || kind === "pemesanan"
        ? { label: "Tgl. Pengiriman", value: deliveryDate, set: setDeliveryDate }
        : kind === "pengiriman-pembelian"
          ? { label: "Tgl. Penerimaan", value: deliveryDate, set: setDeliveryDate }
          : { label: "Tgl. Pengiriman", value: deliveryDate, set: setDeliveryDate };

  const accordion = (key: string, title: string, body: React.ReactNode) => (
    <div className="overflow-hidden rounded-xl border border-slate-200">
      <button
        type="button"
        onClick={() => setOpenSection(openSection === key ? null : key)}
        className="flex w-full items-center justify-between bg-slate-50 px-4 py-3 text-left text-sm font-semibold text-slate-800"
      >
        {title}
        <ChevronDown className={`h-4 w-4 transition ${openSection === key ? "rotate-180" : ""}`} />
      </button>
      {openSection === key && <div className="space-y-3 p-4">{body}</div>}
    </div>
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save("view");
      }}
      className="space-y-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-[25px] font-bold leading-tight text-slate-900">
          {mode === "edit" ? `Edit ${cfg.docLabel} ${doc?.docNo ?? ""}` : `Tambah ${cfg.docLabel}`}
        </h1>
        <Link
          prefetch={false}
          href={mode === "edit" && doc ? `${cfg.basePath}/${doc.id}` : cfg.basePath}
          className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-700 hover:bg-slate-50 lg:hidden"
        >
          Kembali
        </Link>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">{error}</div>
      )}
      {savedNotice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-700">
          {savedNotice}
        </div>
      )}

      <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className={labelCls}>
              <span className="text-red-500">*</span> {cfg.contactLabel}
            </label>
            <select required value={contactId} onChange={(e) => handleContact(e.target.value)} className={inputCls}>
              <option value="">— Pilih {cfg.contactLabel} —</option>
              {options.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Email {cfg.contactLabel}</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={`email@${cfg.contactType === "customer" ? "pelanggan" : "vendor"}.com`}
              className={inputCls}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label className={labelCls}>
              <span className="text-red-500">*</span> Tanggal Transaksi
            </label>
            <input type="date" required value={transDate} onChange={(e) => setTransDate(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>{secondDateField.label}</label>
            <input
              type="date"
              value={secondDateField.value}
              onChange={(e) => secondDateField.set(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Termin</label>
            <select value={termId} onChange={(e) => handleTerm(e.target.value)} className={inputCls}>
              <option value="">— Pilih Termin —</option>
              {options.terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Tgl. Jatuh Tempo</label>
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputCls} />
          </div>
          <div className="relative">
            <label className={labelCls}>Nomor {cfg.docLabel}</label>
            <div className="flex gap-2">
              <input
                disabled
                value={mode === "edit" ? doc?.docNo ?? "" : options.initialNo}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-600"
              />
              <button
                type="button"
                aria-label="Pengaturan penomoran"
                onClick={() => setGearOpen((v) => !v)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50"
              >
                <Settings className="h-4 w-4" />
              </button>
            </div>
            {gearOpen && (
              <div className="absolute right-0 z-30 mt-2 w-72 space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xl">
                <div className="text-sm font-bold text-slate-900">Penomoran {cfg.docLabel}</div>
                <div>
                  <label className={labelCls}>Awalan (prefix)</label>
                  <input
                    value={prefix}
                    onChange={(e) => setPrefix(e.target.value)}
                    placeholder={cfg.defaultPrefix}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Jumlah digit</label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={padding}
                    onChange={(e) => setPadding(e.target.value)}
                    className={inputCls}
                  />
                </div>
                {gearMessage && <div className="text-xs text-slate-600">{gearMessage}</div>}
                <button
                  type="button"
                  disabled={gearBusy}
                  onClick={() => void saveNumbering()}
                  className="w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {gearBusy ? "Menyimpan…" : "Simpan Penomoran"}
                </button>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Berlaku untuk dokumen berikutnya; nomor dokumen yang sudah ada tidak berubah.
                </p>
              </div>
            )}
          </div>
          <div>
            <label className={labelCls}>Referensi</label>
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Nomor referensi"
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Tag</label>
            <input
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder="Tag dokumen"
              list={`flow-tag-options-${kind}`}
              className={inputCls}
            />
            <datalist id={`flow-tag-options-${kind}`}>
              {options.documentTags.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
          <div>
            <label className={labelCls}>Gudang</label>
            <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className={inputCls}>
              <option value="">— Tanpa Gudang —</option>
              {options.warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} - {w.name}
                </option>
              ))}
            </select>
            {options.warehouses.length === 0 && (
              <p className="mt-1 text-[11px] text-slate-500">Belum ada gudang; tambah di menu Inventori.</p>
            )}
          </div>
          {cfg.module === "penjualan" && (
            <div>
              <label className={labelCls}>Salesperson</label>
              <select value={salespersonId} onChange={(e) => setSalespersonId(e.target.value)} className={inputCls}>
                <option value="">— Tanpa Salesperson —</option>
                {options.salespersons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {options.salespersons.length === 0 && (
                <p className="mt-1 text-[11px] text-slate-500">
                  Belum ada kontak karyawan; tambah kontak tipe karyawan di menu Kontak.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Item desktop */}
        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
                <th className="min-w-44 px-2 py-2.5">Produk/Jasa</th>
                <th className="min-w-40 px-2 py-2.5">Deskripsi</th>
                <th className="w-20 px-2 py-2.5 text-right">Qty</th>
                <th className="w-24 px-2 py-2.5">Satuan</th>
                <th className="w-32 px-2 py-2.5 text-right">{cfg.priceLabel}</th>
                <th className="w-20 px-2 py-2.5 text-right">Diskon %</th>
                <th className="w-24 px-2 py-2.5 text-right">Pajak</th>
                <th className="w-28 px-2 py-2.5">Tag Peritem</th>
                <th className="w-32 px-2 py-2.5 text-right">Jumlah</th>
                <th className="w-10 px-2 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item, idx) => (
                <tr key={idx}>
                  <td className="px-2 py-2">
                    <select value={item.productId} onChange={(e) => updateItem(idx, "productId", e.target.value)} className={inputCls}>
                      <option value="">Pilih Produk</option>
                      {options.products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} - {p.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2">
                    <input value={item.description} onChange={(e) => updateItem(idx, "description", e.target.value)} className={inputCls} />
                  </td>
                  <td className="px-2 py-2">
                    <input type="number" min="0" step="any" value={item.qty} onChange={(e) => updateItem(idx, "qty", e.target.value)} className={`${inputCls} text-right`} />
                  </td>
                  <td className="px-2 py-2">
                    <input value={item.unit} onChange={(e) => updateItem(idx, "unit", e.target.value)} className={inputCls} />
                  </td>
                  <td className="px-2 py-2">
                    <input type="number" min="0" step="any" value={item.unitPrice} onChange={(e) => updateItem(idx, "unitPrice", e.target.value)} className={`${inputCls} text-right`} />
                  </td>
                  <td className="px-2 py-2">
                    <input type="number" min="0" step="any" value={item.discountPct} onChange={(e) => updateItem(idx, "discountPct", e.target.value)} className={`${inputCls} text-right`} />
                  </td>
                  <td className="px-2 py-2">
                    <select value={item.taxRate} onChange={(e) => updateItem(idx, "taxRate", e.target.value)} className={inputCls}>
                      <option value="0">Tanpa Pajak</option>
                      {options.taxes.map((t) => (
                        <option key={t.id} value={String(t.rate)}>
                          {t.name} ({t.rate}%)
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2">
                    <input value={item.tag} onChange={(e) => updateItem(idx, "tag", e.target.value)} placeholder="Tag item" className={inputCls} />
                  </td>
                  <td className="px-2 py-2 text-right font-semibold text-blue-700">
                    {fmtNum(totals.items[idx]?.lineTotal ?? 0)}
                  </td>
                  <td className="px-2 py-2">
                    {items.length > 1 && (
                      <button
                        type="button"
                        aria-label="Hapus item"
                        onClick={() => setItems(items.filter((_, i) => i !== idx))}
                        className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Item mobile */}
        <div className="space-y-3 lg:hidden">
          {items.map((item, idx) => (
            <div key={idx} className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/80 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Item #{idx + 1}</span>
                {items.length > 1 && (
                  <button
                    type="button"
                    aria-label="Hapus item"
                    onClick={() => setItems(items.filter((_, i) => i !== idx))}
                    className="rounded-lg p-1 text-rose-500 hover:bg-rose-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
              <div>
                <label className={labelCls}>Produk/Jasa</label>
                <select value={item.productId} onChange={(e) => updateItem(idx, "productId", e.target.value)} className={inputCls}>
                  <option value="">Pilih Produk</option>
                  {options.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Deskripsi</label>
                <input value={item.description} onChange={(e) => updateItem(idx, "description", e.target.value)} className={inputCls} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Kuantitas</label>
                  <input type="number" min="0" step="any" value={item.qty} onChange={(e) => updateItem(idx, "qty", e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Satuan</label>
                  <input value={item.unit} onChange={(e) => updateItem(idx, "unit", e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>{cfg.priceLabel}</label>
                  <input type="number" min="0" step="any" value={item.unitPrice} onChange={(e) => updateItem(idx, "unitPrice", e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Diskon %</label>
                  <input type="number" min="0" step="any" value={item.discountPct} onChange={(e) => updateItem(idx, "discountPct", e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Pajak</label>
                  <select value={item.taxRate} onChange={(e) => updateItem(idx, "taxRate", e.target.value)} className={inputCls}>
                    <option value="0">Tanpa Pajak</option>
                    {options.taxes.map((t) => (
                      <option key={t.id} value={String(t.rate)}>
                        {t.name} ({t.rate}%)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Tag Peritem</label>
                  <input value={item.tag} onChange={(e) => updateItem(idx, "tag", e.target.value)} placeholder="Tag item" className={inputCls} />
                </div>
              </div>
              <div className="text-right text-sm font-bold text-blue-700">
                Jumlah {fmtNum(totals.items[idx]?.lineTotal ?? 0)}
              </div>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setItems([...items, emptyItem()])}
          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 px-3.5 py-2 text-sm font-medium text-blue-700 hover:bg-blue-50"
        >
          <Plus className="h-4 w-4" /> Tambah Item
        </button>

        <div className="space-y-3">
          {accordion(
            "pesan",
            "Pesan / Catatan",
            <>
              <div>
                <label className={labelCls}>Pesan untuk {cfg.contactLabel}</label>
                <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Syarat &amp; Ketentuan</label>
                <textarea value={termsText} onChange={(e) => setTermsText(e.target.value)} rows={3} className={inputCls} />
              </div>
            </>,
          )}
          {accordion(
            "attachment",
            "Attachment",
            <>
              {doc?.attachmentName && (
                <p className="text-sm text-slate-700">
                  Lampiran sekarang: <span className="font-medium">{doc.attachmentName}</span>
                </p>
              )}
              <input
                type="file"
                onChange={(e) => setAttachment(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-slate-700"
              />
              <p className="text-[11px] text-slate-500">
                Maksimal 5 MB. Lampiran diunggah sesudah dokumen tersimpan dan bisa diunduh dari detail.
              </p>
            </>,
          )}
          {accordion(
            "pengiriman",
            "Info Pengiriman",
            <>
              <div>
                <label className={labelCls}>Alamat Pengiriman</label>
                <textarea
                  value={shippingAddress}
                  onChange={(e) => setShippingAddress(e.target.value)}
                  rows={2}
                  className={inputCls}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className={labelCls}>Ekspedisi / Kurir</label>
                  <input value={shippingCourier} onChange={(e) => setShippingCourier(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Biaya Pengiriman</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={shippingFee}
                    onChange={(e) => setShippingFee(e.target.value)}
                    className={`${inputCls} text-right`}
                  />
                </div>
              </div>
            </>,
          )}
        </div>

        <div className="flex justify-end">
          <div className="w-full max-w-sm space-y-1.5 text-sm">
            <div className="flex justify-between text-slate-600">
              <span>Sub Total</span>
              <span>{fmtNum(totals.subtotal)}</span>
            </div>
            {totals.discountTotal > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>Diskon</span>
                <span>-{fmtNum(totals.discountTotal)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-600">
              <span>Pajak</span>
              <span>{fmtNum(totals.taxTotal)}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Biaya Pengiriman</span>
              <span>{fmtNum(Number(shippingFee) || 0)}</span>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-bold text-slate-900">
              <span>Total</span>
              <span>{fmtNum(totals.grandTotal)}</span>
            </div>
            {kind === "pemesanan" && (
              <>
                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-slate-600">Uang Muka / DP</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                    className="w-36 rounded-lg border border-slate-300 px-3 py-1.5 text-right text-sm"
                  />
                </div>
                <div className="flex justify-between font-semibold text-slate-800">
                  <span>Sisa</span>
                  <span>{fmtNum(Math.max(0, totals.grandTotal - (Number(paidAmount) || 0)))}</span>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  DP mengurangi sisa tagihan saat penagihan menutup seluruh sisa item. Jurnal DP
                  tercatat lewat pembayaran tagihan.
                </p>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Footer pola Kledo: Batal kiri, split Simpan kanan */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          prefetch={false}
          href={mode === "edit" && doc ? `${cfg.basePath}/${doc.id}` : cfg.basePath}
          className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Batal
        </Link>
        <div className="flex overflow-hidden rounded-lg">
          {mode === "create" && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void save("new")}
              className="border-r border-blue-500 bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              Simpan &amp; Buat Baru
            </button>
          )}
          <button
            type="submit"
            disabled={saving}
            className="bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {saving ? "Menyimpan…" : "Simpan & Lihat"}
          </button>
        </div>
      </div>
    </form>
  );
}
