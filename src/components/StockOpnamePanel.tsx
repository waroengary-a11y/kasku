"use client";

// Input Stok Real / Stock Opname: hitung fisik, isi stok real,
// selisih qty+rupiah otomatis, simpan hanya baris berubah.
// Riwayat opname tampil di bawah, ketuk untuk detail, tidak bisa
// diedit (koreksi = opname baru).
import { useCallback, useEffect, useMemo, useState } from "react";
import { ClipboardCheck, Search } from "lucide-react";

interface OpnameItem {
  productId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  systemQty: number;
  unitCost: number;
}
interface HistoryRow {
  id: string;
  docNo: string;
  warehouseName?: string;
  createdByName?: string;
  totalDiffValue: number;
  lineCount: number;
  createdAt: string;
}
interface DetailItem {
  productName: string;
  unit: string;
  systemQty: number;
  realQty: number;
  diffQty: number;
  diffValue: number;
  reason: string;
  note: string;
}

const REASONS = [
  { key: "susut", label: "Susut" },
  { key: "rusak", label: "Rusak" },
  { key: "hilang", label: "Hilang" },
  { key: "salah-catat", label: "Salah catat" },
  { key: "lainnya", label: "Lainnya" },
];
const money = (v: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(v || 0);
const qty = (v: number) => v.toLocaleString("id-ID", { maximumFractionDigits: 3 });

export function StockOpnamePanel({ variant }: { variant: "mobile" | "desktop" }) {
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [items, setItems] = useState<OpnameItem[]>([]);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [categoryId, setCategoryId] = useState("");
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, { real: string; reason: string; note: string }>>({});
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [detail, setDetail] = useState<{ row: HistoryRow; items: DetailItem[] } | null>(null);

  const load = useCallback(async (wh: string, cat: string) => {
    setLoading(true);
    const params = new URLSearchParams();
    if (wh) params.set("warehouseId", wh);
    if (cat) params.set("categoryId", cat);
    const res = await fetch(`/api/inventory/opname?${params}`);
    const data = await res.json().catch(() => null);
    setLoading(false);
    if (!res.ok) {
      setError(data?.error ?? "Gagal memuat opname.");
      return;
    }
    setWarehouses(data.warehouses ?? []);
    setWarehouseId(data.warehouseId ?? "");
    setItems(data.items ?? []);
    setCategories(data.categories ?? []);
    setHistory(data.history ?? []);
    setDrafts({});
  }, []);

  useEffect(() => {
    // Panel mobile+desktop sama-sama terpasang (CSS yang menyembunyikan);
    // hanya varian yang terlihat yang boleh fetch, hemat request.
    const isDesktop = window.matchMedia("(min-width: 1024px)").matches;
    if ((variant === "desktop") === isDesktop) void load("", "");
  }, [load, variant]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(
      (i) => !q || i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q),
    );
  }, [items, search]);

  const changed = useMemo(
    () =>
      items
        .map((i) => {
          const d = drafts[i.productId];
          if (!d || d.real.trim() === "") return null;
          const real = Number(d.real.replace(",", "."));
          if (!Number.isFinite(real) || real === i.systemQty) return null;
          return { item: i, real, diff: real - i.systemQty, value: Math.round((real - i.systemQty) * i.unitCost), reason: d.reason, note: d.note };
        })
        .filter(Boolean) as { item: OpnameItem; real: number; diff: number; value: number; reason: string; note: string }[],
    [items, drafts],
  );
  const totalValue = changed.reduce((s, c) => s + c.value, 0);

  async function save() {
    if (!changed.length || saving) return;
    setSaving(true);
    setError("");
    setSuccess("");
    const res = await fetch("/api/inventory/opname", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        warehouseId,
        lines: changed.map((c) => ({ productId: c.item.productId, realQty: c.real, reason: c.reason, note: c.note })),
      }),
    });
    const data = await res.json().catch(() => null);
    setSaving(false);
    if (!res.ok) {
      setError(data?.error ?? "Gagal menyimpan opname.");
      return;
    }
    setSuccess(`Opname ${data.docNo} tersimpan, ${data.lineCount} bahan disesuaikan, selisih ${money(data.totalDiffValue)}.`);
    void load(warehouseId, categoryId);
  }

  async function openDetail(row: HistoryRow) {
    const res = await fetch(`/api/inventory/opname?id=${encodeURIComponent(row.id)}`);
    const data = await res.json().catch(() => null);
    if (res.ok) setDetail({ row, items: data.items ?? [] });
  }

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-2xl border border-slate-100 p-4 shadow-xs space-y-3">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="w-5 h-5 text-blue-600" />
          <h2 className="text-base font-bold text-slate-900">Input Stok Real</h2>
        </div>
        <p className="text-xs text-slate-500">
          Hitung fisik bahan, isi stok real-nya. Kosongkan yang sama dengan sistem, hanya yang berubah yang disimpan.
        </p>
        <div className="flex flex-wrap gap-2">
          <select
            value={warehouseId}
            onChange={(e) => void load(e.target.value, categoryId)}
            className="px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
          >
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </select>
          <select
            value={categoryId}
            onChange={(e) => { setCategoryId(e.target.value); void load(warehouseId, e.target.value); }}
            className="px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
          >
            <option value="">Semua kategori</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <div className="relative flex-1 min-w-44">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari bahan / SKU..."
              className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-sm"
            />
          </div>
        </div>
        {error && <div className="text-sm text-rose-600 bg-rose-50 rounded-xl px-3 py-2">{error}</div>}
        {success && <div className="text-sm text-emerald-700 bg-emerald-50 rounded-xl px-3 py-2">{success}</div>}
        {loading ? (
          <div className="text-sm text-slate-400 py-6 text-center">Memuat bahan...</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {visible.map((i) => {
              const d = drafts[i.productId] ?? { real: "", reason: "susut", note: "" };
              const real = d.real.trim() === "" ? null : Number(d.real.replace(",", "."));
              const diff = real !== null && Number.isFinite(real) ? real - i.systemQty : null;
              return (
                <div key={i.productId} className="py-2.5 flex flex-wrap items-center gap-2">
                  <div className="min-w-40 flex-1">
                    <div className="text-sm font-semibold text-slate-900">{i.name}</div>
                    <div className="text-xs text-slate-400">
                      {i.sku}{i.category ? ` · ${i.category}` : ""} · Sistem {qty(i.systemQty)} {i.unit} · HPP per {i.unit} {money(i.unitCost)}
                    </div>
                  </div>
                  <input
                    inputMode="decimal"
                    value={d.real}
                    onChange={(e) => setDrafts((prev) => ({ ...prev, [i.productId]: { ...d, real: e.target.value } }))}
                    placeholder={qty(i.systemQty)}
                    className="w-24 px-2.5 py-2 rounded-xl border border-slate-200 text-sm text-right"
                    aria-label={`Stok real ${i.name}`}
                  />
                  <span className="text-xs text-slate-400 w-10">{i.unit}</span>
                  {diff !== null && diff !== 0 && (
                    <>
                      <span className={`text-xs font-bold ${diff < 0 ? "text-rose-600" : "text-emerald-600"}`}>
                        {diff > 0 ? "+" : ""}{qty(diff)} · {money(Math.round(diff * i.unitCost))}
                      </span>
                      <select
                        value={d.reason}
                        onChange={(e) => setDrafts((prev) => ({ ...prev, [i.productId]: { ...d, reason: e.target.value } }))}
                        className="px-2 py-2 rounded-xl border border-slate-200 text-xs bg-white"
                      >
                        {REASONS.map((r) => (
                          <option key={r.key} value={r.key}>{r.label}</option>
                        ))}
                      </select>
                      <input
                        value={d.note}
                        onChange={(e) => setDrafts((prev) => ({ ...prev, [i.productId]: { ...d, note: e.target.value } }))}
                        placeholder="Catatan"
                        className="w-32 px-2.5 py-2 rounded-xl border border-slate-200 text-xs"
                      />
                    </>
                  )}
                </div>
              );
            })}
            {visible.length === 0 && <div className="text-sm text-slate-400 py-6 text-center">Tidak ada bahan.</div>}
          </div>
        )}
        <div className="flex items-center justify-between gap-3 pt-1">
          <div className="text-sm text-slate-600">
            {changed.length} bahan berubah · selisih{" "}
            <span className={`font-bold ${totalValue < 0 ? "text-rose-600" : "text-emerald-600"}`}>{money(totalValue)}</span>
          </div>
          <button
            type="button"
            disabled={!changed.length || saving}
            onClick={() => void save()}
            className="px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold disabled:opacity-40"
          >
            {saving ? "Menyimpan..." : "Simpan Opname"}
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-100 p-4 shadow-xs">
        <h3 className="text-sm font-bold text-slate-900 mb-2">Riwayat Opname</h3>
        {history.length === 0 && <div className="text-sm text-slate-400">Belum ada opname.</div>}
        <div className="divide-y divide-slate-100">
          {history.map((h) => (
            <button key={h.id} type="button" onClick={() => void openDetail(h)} className="w-full py-2.5 flex items-center justify-between gap-3 text-left">
              <span className="text-sm">
                <span className="font-semibold text-slate-900">{h.docNo}</span>{" "}
                <span className="text-slate-400 text-xs">
                  {new Date(h.createdAt).toLocaleString("id-ID")} · {h.createdByName ?? "-"} · {h.warehouseName ?? ""} · {h.lineCount} bahan
                </span>
              </span>
              <span className={`text-sm font-bold ${h.totalDiffValue < 0 ? "text-rose-600" : "text-emerald-600"}`}>
                {money(h.totalDiffValue)}
              </span>
            </button>
          ))}
        </div>
        {detail && (
          <div className="mt-3 border-t border-slate-100 pt-3 space-y-1.5">
            <div className="text-sm font-bold text-slate-900">Detail {detail.row.docNo}</div>
            {detail.items.map((d, idx) => (
              <div key={idx} className="text-xs text-slate-600 flex flex-wrap gap-x-2">
                <span className="font-semibold text-slate-900">{d.productName}</span>
                <span>Sistem {qty(d.systemQty)} → Real {qty(d.realQty)} {d.unit}</span>
                <span className={d.diffQty < 0 ? "text-rose-600 font-bold" : "text-emerald-600 font-bold"}>
                  {d.diffQty > 0 ? "+" : ""}{qty(d.diffQty)} · {money(d.diffValue)}
                </span>
                <span>{REASONS.find((r) => r.key === d.reason)?.label ?? d.reason}{d.note ? ` · ${d.note}` : ""}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
