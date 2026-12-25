"use client";

// Field meta dokumen pola Kledo untuk form Tagihan Penjualan/
// Pembelian/Biaya: Email kontak, Gudang, Salesperson, accordion
// Attachment, gear penomoran di samping Nomor.
// State dipegang form induk; simpan lewat saveDocumentMeta sesudah
// dokumen utama tersimpan.

import { useState } from "react";
import { ChevronDown, Settings } from "lucide-react";
import { EMPTY_META, type DocumentMeta } from "@/lib/document-meta-core";

export interface MetaOptions {
  warehouses: Array<{ id: string; code: string; name: string; isDefault: boolean }>;
  salespersons: Array<{ id: string; name: string }>;
}

export type MetaState = DocumentMeta & { attachment: File | null };

export function initialMetaState(meta?: Partial<DocumentMeta> | null): MetaState {
  return { ...EMPTY_META, ...(meta ?? {}), attachment: null };
}

export async function saveDocumentMeta(
  slug: "penjualan" | "pembelian" | "biaya",
  docId: string,
  meta: MetaState,
  options: MetaOptions,
  itemTags: string[],
): Promise<string | null> {
  const warehouse = options.warehouses.find((w) => w.id === meta.warehouseId);
  const salesperson = options.salespersons.find((s) => s.id === meta.salespersonId);
  const res = await fetch(`/api/documents/meta/${slug}/${docId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: meta.email,
      warehouseId: meta.warehouseId,
      warehouseName: warehouse?.name ?? meta.warehouseName,
      salespersonId: meta.salespersonId,
      salespersonName: salesperson?.name ?? meta.salespersonName,
      itemTags,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return data.error || "Gagal menyimpan Email/Gudang/Salesperson dokumen.";
  if (meta.attachment) {
    const form = new FormData();
    form.set("attachment", meta.attachment);
    const up = await fetch(`/api/documents/meta/${slug}/${docId}/attachment`, {
      method: "POST",
      body: form,
    });
    const upData = await up.json().catch(() => ({}));
    if (!up.ok) return upData.error || "Gagal mengunggah lampiran dokumen.";
  }
  return null;
}

const inputCls = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
const labelCls = "mb-1 block text-xs font-medium text-slate-700";

export function NumberingGear({
  docType,
  kind,
  label,
  defaultPrefix,
}: {
  docType?: "INV" | "BILL" | "EXP";
  kind?: string;
  label: string;
  defaultPrefix: string;
}) {
  const [open, setOpen] = useState(false);
  const [prefix, setPrefix] = useState("");
  const [padding, setPadding] = useState("4");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function save() {
    if (!prefix.trim()) {
      setMessage("Awalan nomor wajib diisi.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/documents/numbering", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docType, kind, prefix: prefix.trim(), padding: Number(padding) || 4 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal menyimpan penomoran.");
      setMessage(`Penomoran disimpan. Nomor berikutnya: ${data.nextNo}`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Gagal menyimpan penomoran.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="relative inline-block">
      <button
        type="button"
        aria-label={`Pengaturan penomoran ${label}`}
        onClick={() => setOpen((v) => !v)}
        className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
      >
        <Settings className="h-4 w-4" />
      </button>
      {open && (
        <span className="absolute right-0 z-30 mt-2 block w-72 space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xl">
          <span className="block text-sm font-bold text-slate-900">Penomoran {label}</span>
          <span className="block">
            <label className={labelCls}>Awalan (prefix)</label>
            <input
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              placeholder={defaultPrefix}
              className={inputCls}
            />
          </span>
          <span className="block">
            <label className={labelCls}>Jumlah digit</label>
            <input
              type="number"
              min={1}
              max={10}
              value={padding}
              onChange={(e) => setPadding(e.target.value)}
              className={inputCls}
            />
          </span>
          {message && <span className="block text-xs text-slate-600">{message}</span>}
          <button
            type="button"
            disabled={busy}
            onClick={() => void save()}
            className="w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {busy ? "Menyimpan…" : "Simpan Penomoran"}
          </button>
          <span className="block text-[11px] leading-relaxed text-slate-500">
            Berlaku untuk dokumen berikutnya; nomor dokumen yang sudah ada tidak berubah.
          </span>
        </span>
      )}
    </span>
  );
}

export function DocumentMetaFields({
  meta,
  onChange,
  options,
  contactLabel,
  showWarehouse = true,
  showSalesperson = true,
}: {
  meta: MetaState;
  onChange: (meta: MetaState) => void;
  options: MetaOptions;
  contactLabel: string;
  showWarehouse?: boolean;
  showSalesperson?: boolean;
}) {
  const [openSection, setOpenSection] = useState<string | null>(null);
  const set = (patch: Partial<MetaState>) => onChange({ ...meta, ...patch });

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
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div>
          <label className={labelCls}>Email {contactLabel}</label>
          <input
            type="email"
            value={meta.email ?? ""}
            onChange={(e) => set({ email: e.target.value })}
            placeholder={`email@${contactLabel.toLowerCase()}.com`}
            className={inputCls}
          />
        </div>
        {showWarehouse && (
          <div>
            <label className={labelCls}>Gudang</label>
            <select
              value={meta.warehouseId ?? ""}
              onChange={(e) => set({ warehouseId: e.target.value || null })}
              className={inputCls}
            >
              <option value="">— Gudang Utama —</option>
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
        )}
        {showSalesperson && (
          <div>
            <label className={labelCls}>Salesperson</label>
            <select
              value={meta.salespersonId ?? ""}
              onChange={(e) => set({ salespersonId: e.target.value || null })}
              className={inputCls}
            >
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

      <div className="space-y-3">
        {accordion(
          "attachment",
          "Attachment",
          <>
            {meta.attachmentName && (
              <p className="text-sm text-slate-700">
                Lampiran sekarang: <span className="font-medium">{meta.attachmentName}</span>
              </p>
            )}
            <input
              type="file"
              onChange={(e) => set({ attachment: e.target.files?.[0] ?? null })}
              className="block w-full text-sm text-slate-700"
            />
            <p className="text-[11px] text-slate-500">
              Maksimal 5 MB (JPG/PNG/WebP/PDF). Diunggah sesudah dokumen tersimpan, bisa diunduh dari detail.
            </p>
          </>,
        )}
      </div>
    </div>
  );
}
