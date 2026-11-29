"use client";

import { useState, useMemo } from "react";
import { ArrowRightLeft, Trash2, Save, Search, Info, Check } from "lucide-react";
import type { ProductUnitConversion } from "@/lib/channel-settings";

// ─── Types ───────────────────────────────────────────────────────
interface ProductItem {
  id: string;
  name: string;
  unit: string;      // satuan stok (misal: Potong, Gram, Ml, Pcs)
  buyPrice: number;
  isPurchased: boolean;
  trackInventory: boolean;
}

interface KonversiClientProps {
  initialProducts: ProductItem[];
  initialUnitConversions: Record<string, ProductUnitConversion>;
}

function money(n: number) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);
}

// Contoh satuan populer sebagai quick-pick
const UNIT_SUGGESTIONS = ["Kg", "Gram", "Liter", "Ml", "Pcs", "Potong", "Lusin", "Dus", "Sak", "Karung", "Botol", "Pack"];

export function KonversiClient({ initialProducts, initialUnitConversions }: KonversiClientProps) {
  const [conversions, setConversions] = useState<Record<string, ProductUnitConversion>>(initialUnitConversions);
  const [drafts, setDrafts] = useState<Record<string, { purchaseUnit: string; conversionFactor: string }>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "with" | "without">("all");

  // Produk yang bisa dibeli (bahan baku / barang yang dibeli)
  const purchasableProducts = useMemo(
    () =>
      initialProducts
        .filter((p) => p.isPurchased || p.trackInventory)
        .filter((p) => p.name.toLowerCase().includes(search.toLowerCase())),
    [initialProducts, search]
  );

  const displayList = useMemo(() => {
    if (filterMode === "with") return purchasableProducts.filter((p) => Boolean(conversions[p.id]));
    if (filterMode === "without") return purchasableProducts.filter((p) => !conversions[p.id]);
    return purchasableProducts;
  }, [purchasableProducts, conversions, filterMode]);

  function getDraft(pid: string) {
    if (drafts[pid]) return drafts[pid];
    const saved = conversions[pid];
    return {
      purchaseUnit: saved?.purchaseUnit ?? "",
      conversionFactor: saved?.conversionFactor ? String(saved.conversionFactor) : "",
    };
  }

  function setDraft(pid: string, field: "purchaseUnit" | "conversionFactor", val: string) {
    setDrafts((prev) => ({
      ...prev,
      [pid]: { ...getDraft(pid), [field]: val },
    }));
  }

  function isDirty(pid: string): boolean {
    if (!drafts[pid]) return false;
    const saved = conversions[pid];
    const d = drafts[pid];
    return (
      d.purchaseUnit !== (saved?.purchaseUnit ?? "") ||
      d.conversionFactor !== (saved?.conversionFactor ? String(saved.conversionFactor) : "")
    );
  }

  async function saveOne(pid: string) {
    setSaving(pid);
    try {
      const d = getDraft(pid);
      const factor = Number(d.conversionFactor);
      const nextConversions = { ...conversions };

      if (d.purchaseUnit.trim() && factor > 0) {
        nextConversions[pid] = { purchaseUnit: d.purchaseUnit.trim(), conversionFactor: factor };
      } else {
        delete nextConversions[pid];
      }

      const res = await fetch("/api/channel-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unitConversions: nextConversions }),
      });
      if (!res.ok) throw new Error("Gagal menyimpan");

      setConversions(nextConversions);
      setDrafts((prev) => { const n = { ...prev }; delete n[pid]; return n; });
      setSavedMsg(pid);
      setTimeout(() => setSavedMsg(null), 2000);
    } catch (e) {
      alert("Gagal: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setSaving(null);
    }
  }

  async function deleteConversion(pid: string) {
    if (!confirm("Hapus konversi untuk produk ini?")) return;
    setSaving(pid);
    try {
      const nextConversions = { ...conversions };
      delete nextConversions[pid];
      const res = await fetch("/api/channel-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unitConversions: nextConversions }),
      });
      if (!res.ok) throw new Error("Gagal");
      setConversions(nextConversions);
      setDrafts((prev) => { const n = { ...prev }; delete n[pid]; return n; });
    } catch (e) {
      alert("Gagal: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="max-w-3xl mx-auto px-4 pb-16 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-100 flex items-center justify-center">
            <ArrowRightLeft className="w-5 h-5 text-purple-700" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Konversi Satuan</h1>
            <p className="text-xs text-slate-500">Atur konversi satuan beli ke satuan stok per produk</p>
          </div>
        </div>
      </div>

      {/* Info */}
      <div className="flex gap-2 p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-700">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p><strong>Cara kerja:</strong> Stok disimpan dalam satuan terkecil (misal: Potong, Gram, Ml).</p>
          <p>Contoh: Beli <strong>1 Kg Ayam</strong> = masuk stok <strong>8 Potong</strong>. HPP per Potong = Harga Beli ÷ 8.</p>
          <p>Konversi bebas: Kg↔Gram, Liter↔Ml, Sak↔Kg, Karung↔Pcs, dll.</p>
        </div>
      </div>

      {/* Stats / Filter */}
      <div className="grid grid-cols-3 gap-3 text-center text-xs">
        <button
          type="button"
          onClick={() => setFilterMode("all")}
          className={`p-3 bg-white border rounded-xl transition ${
            filterMode === "all" ? "border-purple-400 ring-2 ring-purple-100" : "border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="text-2xl font-bold text-slate-900">{purchasableProducts.length}</div>
          <div className="text-slate-500 mt-0.5">Total Produk Beli</div>
        </button>
        <button
          type="button"
          onClick={() => setFilterMode("with")}
          className={`p-3 bg-white border rounded-xl transition ${
            filterMode === "with" ? "border-purple-400 ring-2 ring-purple-100" : "border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="text-2xl font-bold text-purple-600">
            {purchasableProducts.filter((p) => conversions[p.id]).length}
          </div>
          <div className="text-slate-500 mt-0.5">Ada Konversi</div>
        </button>
        <button
          type="button"
          onClick={() => setFilterMode("without")}
          className={`p-3 bg-white border rounded-xl transition ${
            filterMode === "without" ? "border-purple-400 ring-2 ring-purple-100" : "border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="text-2xl font-bold text-slate-400">
            {purchasableProducts.filter((p) => !conversions[p.id]).length}
          </div>
          <div className="text-slate-500 mt-0.5">Tanpa Konversi</div>
        </button>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari produk..."
          className="w-full pl-9 pr-3 py-2.5 bg-white border border-slate-200 rounded-xl text-sm shadow-sm"
        />
      </div>

      {/* Product list */}
      {displayList.length === 0 ? (
        <div className="text-center py-12 text-slate-400 text-sm">
          {search ? "Produk tidak ditemukan" : "Belum ada produk yang bisa dibeli (isPurchased)."}
        </div>
      ) : (
        <div className="space-y-3">
          {displayList.map((prod) => {
            const draft = getDraft(prod.id);
            const saved = conversions[prod.id];
            const factor = Number(draft.conversionFactor);
            const hasConversion = !!saved;

            return (
              <div
                key={prod.id}
                className={`bg-white border rounded-xl p-4 space-y-3 ${
                  hasConversion ? "border-purple-200" : "border-slate-200"
                }`}
              >
                {/* Product header */}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-slate-900 text-sm">{prod.name}</span>
                      {hasConversion && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-purple-100 text-purple-700 rounded-full flex items-center gap-1">
                          <Check className="w-2.5 h-2.5" />
                          {saved.purchaseUnit} → {prod.unit}
                        </span>
                      )}
                      {isDirty(prod.id) && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-orange-100 text-orange-700 rounded-full">
                          Belum disimpan
                        </span>
                      )}
                      {savedMsg === prod.id && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-green-100 text-green-700 rounded-full">
                          ✓ Tersimpan
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Satuan Stok: <strong>{prod.unit}</strong>
                      {prod.buyPrice > 0 && <span className="ml-2">• Harga Beli: {money(prod.buyPrice)}</span>}
                    </div>
                  </div>
                  {hasConversion && (
                    <button
                      type="button"
                      onClick={() => deleteConversion(prod.id)}
                      disabled={saving === prod.id}
                      className="p-1.5 text-slate-300 hover:text-rose-500 transition-colors"
                      title="Hapus konversi"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Konversi inputs */}
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr_auto] items-end gap-2">
                  {/* Satuan Beli */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">Satuan Beli</label>
                    <input
                      type="text"
                      value={draft.purchaseUnit}
                      onChange={(e) => setDraft(prod.id, "purchaseUnit", e.target.value)}
                      placeholder="Misal: Kg, Liter, Sak"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-medium"
                    />
                    {/* Quick picks */}
                    <div className="flex flex-wrap gap-1">
                      {UNIT_SUGGESTIONS.map((u) => (
                        <button
                          key={u}
                          type="button"
                          onClick={() => setDraft(prod.id, "purchaseUnit", u)}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                            draft.purchaseUnit === u
                              ? "bg-purple-600 text-white border-purple-600"
                              : "bg-white text-slate-600 border-slate-200 hover:border-purple-400"
                          }`}
                        >
                          {u}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Arrow */}
                  <div className="hidden sm:flex items-center justify-center pb-6">
                    <ArrowRightLeft className="w-5 h-5 text-slate-400" />
                  </div>

                  {/* Faktor konversi */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">
                      1 {draft.purchaseUnit || "Satuan Beli"} = ? {prod.unit}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={draft.conversionFactor}
                      onChange={(e) => setDraft(prod.id, "conversionFactor", e.target.value)}
                      placeholder="Misal: 8 atau 1000"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-bold text-right"
                    />
                    {/* Contoh faktor cepat */}
                    <div className="flex flex-wrap gap-1">
                      {[1, 8, 10, 100, 1000, 12].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setDraft(prod.id, "conversionFactor", String(n))}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                            draft.conversionFactor === String(n)
                              ? "bg-purple-600 text-white border-purple-600"
                              : "bg-white text-slate-600 border-slate-200 hover:border-purple-400"
                          }`}
                        >
                          ×{n}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Tombol simpan */}
                  <div className="flex items-end pb-6">
                    <button
                      type="button"
                      disabled={saving === prod.id || !draft.purchaseUnit.trim() || !(factor > 0)}
                      onClick={() => saveOne(prod.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 bg-purple-600 text-white text-xs font-semibold rounded-lg hover:bg-purple-700 disabled:opacity-40 whitespace-nowrap"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {saving === prod.id ? "..." : "Simpan"}
                    </button>
                  </div>
                </div>

                {/* Simulasi */}
                {draft.purchaseUnit.trim() && factor > 0 && prod.buyPrice > 0 && (
                  <div className="p-2.5 bg-purple-50 border border-purple-100 rounded-lg text-xs text-purple-800 space-y-0.5">
                    <div className="font-semibold">Simulasi Pembelian:</div>
                    <div>
                      Beli 1 {draft.purchaseUnit} @ {money(prod.buyPrice)}
                      {" → "}masuk stok <strong>{factor} {prod.unit}</strong>
                      {" • "}HPP per {prod.unit} = <strong>{money(Math.round(prod.buyPrice / factor))}</strong>
                    </div>
                    <div className="text-purple-600">
                      Beli 10 {draft.purchaseUnit} → stok +<strong>{factor * 10} {prod.unit}</strong>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
