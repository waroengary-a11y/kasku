"use client";

import { useMemo, useState } from "react";
import { Search, Save, Tag, Info } from "lucide-react";
import { CurrencyInput } from "@/components/CurrencyInput";
import type { ProductUnitConversion, RecipeIngredient } from "@/lib/channel-settings";

interface ProductItem {
  id: string;
  name: string;
  sku: string;
  unit: string;
  buyPrice: number;
  sellPrice: number;
  isPurchased: boolean;
  isSold: boolean;
  trackInventory: boolean;
  categoryId: string | null;
}

interface PusatHargaClientProps {
  initialProducts: ProductItem[];
  initialRecipes: Record<string, RecipeIngredient[]>;
  initialUnitConversions: Record<string, ProductUnitConversion>;
  initialUpPrices: Record<string, number>;
  stockAvgCosts?: Record<string, number>;
  latestPurchaseCosts?: Record<string, number>;
}

function money(n: number) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);
}

/**
 * Pusat Harga — satu tempat mengatur Harga Dasar (offline) dan Harga UP
 * semua menu yang dijual.
 * - Harga Dasar: harga bayar offline + patokan estimasi HPP/laba.
 * - Harga UP: ditentukan manual oleh owner. Offline jadi harga pasang
 *   yang didiskon otomatis ke Harga Dasar; di GoFood/GrabFood/ShopeeFood
 *   jadi harga penuh tanpa diskon otomatis.
 */
export function PusatHargaClient({
  initialProducts,
  initialRecipes,
  initialUnitConversions,
  initialUpPrices,
  stockAvgCosts = {},
  latestPurchaseCosts = {},
}: PusatHargaClientProps) {
  const [products, setProducts] = useState<ProductItem[]>(initialProducts);
  const [upPrices, setUpPrices] = useState<Record<string, number>>(initialUpPrices);
  const [drafts, setDrafts] = useState<Record<string, { dasar: string; up: string }>>({});
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState("");

  const recipes = initialRecipes;
  const unitConversions = initialUnitConversions;

  // Estimasi HPP dari resep (bertumpuk untuk sub-resep) — sama seperti
  // halaman Resep Menu, hanya untuk patokan saat menentukan harga.
  function hasSavedRecipe(id: string): boolean {
    return (recipes[id]?.length ?? 0) > 0;
  }
  function getRecipeHpp(menuId: string, seen: Set<string>): number {
    if (seen.has(menuId)) return 0;
    const recipe = recipes[menuId];
    if (!recipe || recipe.length === 0) return 0;
    const nextSeen = new Set(seen).add(menuId);
    return recipe.reduce(
      (s, r) => s + getIngredientUnitCost(r.ingredientProductId, nextSeen) * (Number(r.qtyPerPortion) || 0),
      0
    );
  }
  function getIngredientUnitCost(ingId: string, seen: Set<string> = new Set()): number {
    if (hasSavedRecipe(ingId)) return getRecipeHpp(ingId, seen);
    const ing = products.find((p) => p.id === ingId);
    if (!ing) return 0;
    const conv = unitConversions[ingId];
    if (conv && conv.conversionFactor > 0) return ing.buyPrice / conv.conversionFactor;
    const avg = stockAvgCosts[ingId] ?? 0;
    if (avg > 0) return avg;
    const latestPurchase = latestPurchaseCosts[ingId] ?? 0;
    if (latestPurchase > 0) return latestPurchase;
    return ing.buyPrice;
  }
  function menuHpp(menuId: string): number {
    return hasSavedRecipe(menuId) ? getRecipeHpp(menuId, new Set()) : 0;
  }

  const menus = useMemo(
    () =>
      products
        .filter((p) => p.isSold)
        .filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase())),
    [products, search]
  );

  function draftOf(p: ProductItem) {
    return drafts[p.id] ?? { dasar: String(p.sellPrice || ""), up: String(upPrices[p.id] || "") };
  }
  function isDirty(p: ProductItem) {
    const d = drafts[p.id];
    if (!d) return false;
    return Number(d.dasar || 0) !== p.sellPrice || Number(d.up || 0) !== (upPrices[p.id] ?? 0);
  }
  const dirtyMenus = products.filter((p) => p.isSold && isDirty(p));

  async function saveAll() {
    if (dirtyMenus.length === 0 || saving) return;
    setSaving(true);
    setError("");
    setSavedMsg(null);
    try {
      const nextUpPrices = { ...upPrices };
      const nextProducts = [...products];
      for (const p of dirtyMenus) {
        const d = draftOf(p);
        const dasar = Number(d.dasar || 0);
        const up = Number(d.up || 0);
        if (dasar !== p.sellPrice) {
          const res = await fetch(`/api/products/${p.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sellPrice: dasar }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || `Gagal menyimpan Harga Dasar ${p.name}.`);
          }
          const idx = nextProducts.findIndex((x) => x.id === p.id);
          if (idx >= 0) nextProducts[idx] = { ...nextProducts[idx], sellPrice: dasar };
        }
        if (up > 0) nextUpPrices[p.id] = up;
        else delete nextUpPrices[p.id];
      }
      const res = await fetch("/api/channel-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ upPrices: nextUpPrices }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Gagal menyimpan Harga UP.");
      }
      setProducts(nextProducts);
      setUpPrices(nextUpPrices);
      setDrafts({});
      setSavedMsg(`Harga ${dirtyMenus.length} menu tersimpan.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan harga.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 pb-24">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Tag className="w-5 h-5 text-blue-600" /> Pusat Harga
          </h1>
          <p className="text-sm text-slate-500 mt-0.5 max-w-2xl">
            Atur <b>Harga Dasar</b> dan <b>Harga UP</b> semua menu yang dijual dari satu tempat.
            Offline pelanggan membayar Harga Dasar (UP didiskon otomatis), di GoFood/GrabFood/ShopeeFood
            harga yang berlaku Harga UP penuh tanpa diskon otomatis.
          </p>
        </div>
        <button
          type="button"
          onClick={saveAll}
          disabled={saving || dirtyMenus.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-40"
        >
          <Save className="w-4 h-4" />
          {saving ? "Menyimpan..." : dirtyMenus.length > 0 ? `Simpan Semua (${dirtyMenus.length})` : "Simpan Semua"}
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700">{error}</div>
      )}
      {savedMsg && !error && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-700">{savedMsg}</div>
      )}

      <div className="relative max-w-sm">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari menu..."
          className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
        />
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden overflow-x-auto">
        <table className="w-full text-sm min-w-[760px]">
          <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-3">Menu</th>
              <th className="px-4 py-3 text-right">HPP</th>
              <th className="px-4 py-3 text-right w-44">Harga Dasar (Offline)</th>
              <th className="px-4 py-3 text-right w-44">Harga UP</th>
              <th className="px-4 py-3 text-right">Laba Offline</th>
              <th className="px-4 py-3 text-right">Selisih UP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {menus.map((p) => {
              const d = draftOf(p);
              const dasar = Number(d.dasar || 0);
              const up = Number(d.up || 0);
              const hpp = menuHpp(p.id);
              const dirty = isDirty(p);
              return (
                <tr key={p.id} className={dirty ? "bg-amber-50/60" : "hover:bg-slate-50"}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{p.name}</div>
                    <div className="text-xs text-slate-400 font-mono">{p.sku}</div>
                    {up > 0 && up <= dasar && (
                      <div className="text-[11px] font-semibold text-rose-600 mt-0.5">
                        UP tidak lebih besar dari Dasar — diskon otomatis offline tidak jalan.
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right text-slate-600">
                    {hpp > 0 ? money(Math.round(hpp)) : <span className="text-slate-300">—</span>}
                  </td>
                  <td className="px-4 py-3">
                    <CurrencyInput
                      value={d.dasar}
                      onValueChange={(v) => setDrafts((prev) => ({ ...prev, [p.id]: { ...draftOf(p), dasar: v } }))}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm font-bold text-right bg-white"
                      placeholder="0"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <CurrencyInput
                      value={d.up}
                      onValueChange={(v) => setDrafts((prev) => ({ ...prev, [p.id]: { ...draftOf(p), up: v } }))}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm font-bold text-right bg-white"
                      placeholder="Kosong = tanpa UP"
                    />
                  </td>
                  <td className={`px-4 py-3 text-right font-semibold ${dasar - hpp >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                    {hpp > 0 ? money(Math.round(dasar - hpp)) : <span className="text-slate-300">—</span>}
                  </td>
                  <td className="px-4 py-3 text-right text-slate-600">
                    {up > dasar ? `+${money(up - dasar)}` : <span className="text-slate-300">—</span>}
                  </td>
                </tr>
              );
            })}
            {menus.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">
                  Belum ada menu yang dijual.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-start gap-2 text-xs text-slate-500">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <p>
          Baris berwarna kuning berarti belum disimpan. Harga UP dikosongkan = menu itu tidak memakai UP,
          harga berlaku sama di semua channel. Estimasi HPP mengikuti resep menu (termasuk resep dasar).
        </p>
      </div>

      {dirtyMenus.length > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-900 text-white shadow-2xl">
          <span className="text-sm font-semibold">{dirtyMenus.length} menu berubah</span>
          <button
            type="button"
            onClick={saveAll}
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 text-sm font-bold hover:bg-blue-500 disabled:opacity-50"
          >
            <Save className="w-4 h-4" /> {saving ? "Menyimpan..." : "Simpan Semua"}
          </button>
        </div>
      )}
    </div>
  );
}
