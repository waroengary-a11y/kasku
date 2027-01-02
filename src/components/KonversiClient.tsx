"use client";

import { useState, useMemo } from "react";
import { ArrowRightLeft, Trash2, Save, Search, Info, Check } from "lucide-react";
import type { ProductUnitConversion } from "@/lib/channel-settings";
import { resolveStockUnitCost } from "@/lib/recipe-expansion";

// ─── Types ───────────────────────────────────────────────────────
interface ProductItem {
  id: string;
  name: string;
  unit: string;      // satuan default produk di master
  buyPrice: number;
  isPurchased: boolean;
  trackInventory: boolean;
}

interface KonversiClientProps {
  initialProducts: ProductItem[];
  initialUnitConversions: Record<string, ProductUnitConversion>;
  // Untuk tampilan "HPP per satuan stok" mengikuti prioritas generik:
  // avgCost stok > harga pembelian terakhir > buyPrice terkonversi.
  stockAvgCosts?: Record<string, number>;
  latestPurchaseCosts?: Record<string, number>;
}

interface DraftConversion {
  purchaseUnit: string;
  stockUnit: string;
  conversionFactor: string;
}

function money(n: number) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);
}

const UNIT_SUGGESTIONS = ["Kg", "Gram", "Liter", "Ml", "Pcs", "Potong", "Lusin", "Dus", "Sak", "Karung", "Botol", "Pack"];

export function KonversiClient({
  initialProducts,
  initialUnitConversions,
  stockAvgCosts = {},
  latestPurchaseCosts = {},
}: KonversiClientProps) {
  const [conversions, setConversions] = useState<Record<string, ProductUnitConversion>>(initialUnitConversions);
  const [drafts, setDrafts] = useState<Record<string, DraftConversion>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "with" | "without">("all");

  // Konversi hanya untuk barang yang dibeli (isPurchased)
  const purchasableProducts = useMemo(
    () =>
      initialProducts
        .filter((p) => p.isPurchased)
        .filter((p) => p.name.toLowerCase().includes(search.toLowerCase())),
    [initialProducts, search]
  );

  const displayList = useMemo(() => {
    if (filterMode === "with") return purchasableProducts.filter((p) => Boolean(conversions[p.id]));
    if (filterMode === "without") return purchasableProducts.filter((p) => !conversions[p.id]);
    return purchasableProducts;
  }, [purchasableProducts, conversions, filterMode]);

  function getDraft(prod: ProductItem): DraftConversion {
    if (drafts[prod.id]) return drafts[prod.id];
    const saved = conversions[prod.id];
    return {
      purchaseUnit: saved?.purchaseUnit ?? "",
      stockUnit: prod.unit || saved?.stockUnit || "",
      conversionFactor: saved?.conversionFactor ? String(saved.conversionFactor) : "",
    };
  }

  function setDraft(prod: ProductItem, field: keyof DraftConversion, val: string) {
    const current = getDraft(prod);
    setDrafts((prev) => ({
      ...prev,
      [prod.id]: { ...current, [field]: val },
    }));
  }

  function isDirty(prod: ProductItem): boolean {
    const d = drafts[prod.id];
    if (!d) return false;
    const saved = conversions[prod.id];
    return (
      d.purchaseUnit !== (saved?.purchaseUnit ?? "") ||
      d.stockUnit !== (saved?.stockUnit ?? prod.unit ?? "") ||
      d.conversionFactor !== (saved?.conversionFactor ? String(saved.conversionFactor) : "")
    );
  }

  async function saveOne(prod: ProductItem) {
    setSaving(prod.id);
    try {
      const d = getDraft(prod);
      const factor = Number(d.conversionFactor);
      const nextConversions = { ...conversions };

      if (d.purchaseUnit.trim() && factor > 0) {
        nextConversions[prod.id] = {
          purchaseUnit: d.purchaseUnit.trim(),
          conversionFactor: factor,
          stockUnit: d.stockUnit.trim() || prod.unit,
        };
      } else {
        delete nextConversions[prod.id];
      }

      const res = await fetch("/api/channel-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unitConversions: nextConversions, _expected: { unitConversions: conversions } }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Gagal menyimpan");

      setConversions(nextConversions);
      setDrafts((prev) => {
        const n = { ...prev };
        delete n[prod.id];
        return n;
      });
      setSavedMsg(prod.id);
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
        body: JSON.stringify({ unitConversions: nextConversions, _expected: { unitConversions: conversions } }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Gagal menyimpan");
      setConversions(nextConversions);
      setDrafts((prev) => {
        const n = { ...prev };
        delete n[pid];
        return n;
      });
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
            <p className="text-xs text-slate-500">
              Atur konversi barang yang dibeli ke satuan stok &amp; resep (bebas antar satuan)
            </p>
          </div>
        </div>
      </div>

      {/* Info */}
      <div className="flex gap-2 p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-700">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p>
            <strong>Cara kerja:</strong> Hanya barang yang dibeli tampil di sini. Satuan hasil konversi otomatis dipakai di halaman <strong>Resep Menu</strong> dan perhitungan stok.
          </p>
          <p>
            Contoh bebas: <strong>1 Kg = 8 Potong</strong>, <strong>1 Kg = 1000 Gram</strong>, <strong>1 Pcs = 0.25 Kg</strong>, <strong>1 Liter = 1000 Ml</strong>.
          </p>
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
          <div className="text-slate-500 mt-0.5">Total Barang Beli</div>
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
          placeholder="Cari barang yang dibeli..."
          className="w-full pl-9 pr-3 py-2.5 bg-white border border-slate-200 rounded-xl text-sm shadow-sm"
        />
      </div>

      {/* Product list */}
      {displayList.length === 0 ? (
        <div className="text-center py-12 text-slate-400 text-sm">
          {search ? "Barang tidak ditemukan" : "Belum ada produk dengan status dibeli."}
        </div>
      ) : (
        <div className="space-y-3">
          {displayList.map((prod) => {
            const draft = getDraft(prod);
            const saved = conversions[prod.id];
            const factor = Number(draft.conversionFactor);
            const hasConversion = !!saved;
            const targetUnit = draft.stockUnit.trim() || prod.unit;
            const savedTargetUnit = prod.unit || saved?.stockUnit?.trim();
            // HPP per satuan stok mengikuti prioritas generik (avgCost >
            // pembelian terakhir > buyPrice/faktor) — bukan buyPrice saja,
            // jadi tetap tampil benar walau buyPrice master 0. avgCost &
            // pembelian terakhir hanya sebanding bila faktor draft sama
            // dengan faktor tersimpan; saat faktor sedang diubah, tampil
            // simulasi dari buyPrice/faktor draft (avg akan diskala ulang
            // oleh server saat konversi disimpan).
            const hppPerUnit =
              saved && saved.conversionFactor === factor
                ? resolveStockUnitCost({
                    avgCost: stockAvgCosts[prod.id],
                    latestPurchaseCost: latestPurchaseCosts[prod.id],
                    buyPrice: prod.buyPrice,
                    conversionFactor: factor,
                  })
                : factor > 0
                  ? prod.buyPrice / factor
                  : prod.buyPrice;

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
                          1 {saved.purchaseUnit} = {saved.conversionFactor} {savedTargetUnit}
                        </span>
                      )}
                      {isDirty(prod) && (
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
                      Satuan Default Produk: <strong>{prod.unit}</strong>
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
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
                  {/* Satuan Beli */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">Satuan Beli (Dari)</label>
                    <input
                      type="text"
                      value={draft.purchaseUnit}
                      onChange={(e) => setDraft(prod, "purchaseUnit", e.target.value)}
                      placeholder="Misal: Kg, Liter, Sak"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-medium"
                    />
                    <div className="flex flex-wrap gap-1">
                      {UNIT_SUGGESTIONS.slice(0, 6).map((u) => (
                        <button
                          key={u}
                          type="button"
                          onClick={() => setDraft(prod, "purchaseUnit", u)}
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

                  {/* Satuan Hasil / Pakai */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">Satuan Pakai / Resep (Ke)</label>
                    <input
                      type="text"
                      value={draft.stockUnit}
                      onChange={(e) => setDraft(prod, "stockUnit", e.target.value)}
                      placeholder={prod.unit || "Misal: Potong, Gram, Pcs"}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-medium"
                    />
                    <div className="flex flex-wrap gap-1">
                      {UNIT_SUGGESTIONS.slice(0, 6).map((u) => (
                        <button
                          key={u}
                          type="button"
                          onClick={() => setDraft(prod, "stockUnit", u)}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                            draft.stockUnit === u
                              ? "bg-amber-600 text-white border-amber-600"
                              : "bg-white text-slate-600 border-slate-200 hover:border-amber-400"
                          }`}
                        >
                          {u}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Faktor konversi */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">
                      1 {draft.purchaseUnit || "Satuan Beli"} = ? {targetUnit}
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={draft.conversionFactor}
                        onChange={(e) => setDraft(prod, "conversionFactor", e.target.value)}
                        placeholder="Misal: 8 / 1000"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-bold text-right"
                      />
                      <button
                        type="button"
                        disabled={saving === prod.id || !draft.purchaseUnit.trim() || !(factor > 0)}
                        onClick={() => saveOne(prod)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-purple-600 text-white text-xs font-semibold rounded-lg hover:bg-purple-700 disabled:opacity-40 whitespace-nowrap"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {saving === prod.id ? "..." : "Simpan"}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {[1, 8, 10, 12, 100, 1000].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setDraft(prod, "conversionFactor", String(n))}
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
                </div>

                {/* Simulasi */}
                {draft.purchaseUnit.trim() && factor > 0 && (
                  <div className="p-2.5 bg-purple-50 border border-purple-100 rounded-lg text-xs text-purple-800 space-y-0.5">
                    <div className="font-semibold">
                      1 {draft.purchaseUnit} = {factor} {targetUnit}
                    </div>
                    {prod.buyPrice > 0 && (
                      <div>
                        Beli 1 {draft.purchaseUnit} @ {money(prod.buyPrice)}
                        {" → "}masuk stok <strong>{factor} {targetUnit}</strong>
                      </div>
                    )}
                    {hppPerUnit > 0 && (
                      <div>
                        HPP per {targetUnit} = <strong>{money(Math.round(hppPerUnit))}</strong>{" "}
                        <span className="text-purple-500">
                          (biaya stok rata-rata / pembelian terakhir / harga beli master)
                        </span>
                      </div>
                    )}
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
