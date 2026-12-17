"use client";

import { useState, useMemo } from "react";
import { ChefHat, Plus, Trash2, Search, ChevronDown, ChevronUp, Save, Info } from "lucide-react";
import type { ProductUnitConversion, RecipeIngredient } from "@/lib/channel-settings";

// ─── Types ───────────────────────────────────────────────────────
interface ProductItem {
  id: string;
  name: string;
  unit: string;
  buyPrice: number;
  sellPrice: number;
  isPurchased: boolean;
  isSold: boolean;
  trackInventory: boolean;
  categoryId: string | null;
}

interface ResepClientProps {
  initialProducts: ProductItem[];
  initialRecipes: Record<string, RecipeIngredient[]>;
  initialUnitConversions: Record<string, ProductUnitConversion>;
  stockAvgCosts?: Record<string, number>;
  latestPurchaseCosts?: Record<string, number>;
}

// ─── Helpers ─────────────────────────────────────────────────────
function money(n: number) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);
}

export function ResepClient({
  initialProducts,
  initialRecipes,
  initialUnitConversions,
  stockAvgCosts = {},
  latestPurchaseCosts = {},
}: ResepClientProps) {
  const [recipes, setRecipes] = useState<Record<string, RecipeIngredient[]>>(initialRecipes);
  const [unitConversions] = useState<Record<string, ProductUnitConversion>>(initialUnitConversions);
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, RecipeIngredient[]>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  // Menu items = produk yang dijual + resep dasar (tidak dijual, tapi punya
  // resep dan dipakai sebagai bahan sub-resep, mis. AYAM GEPREK POLOS)
  const menuItems = useMemo(
    () =>
      initialProducts
        .filter((p) => p.isSold || hasSavedRecipe(p.id))
        .filter((p) => p.name.toLowerCase().includes(search.toLowerCase())),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [initialProducts, search, recipes]
  );

  // Resep bertingkat: produk yang punya resep sendiri boleh jadi bahan
  // (sub-resep, mis. AYAM GEPREK di dalam paket). HPP-nya dihitung dari
  // resepnya; kemasan khas tiap paket tetap bahan terpisah di paket itu.
  function hasSavedRecipe(id: string): boolean {
    return (recipes[id]?.length ?? 0) > 0;
  }

  // Cegah lingkaran: resep kandidat tidak boleh memuat menu ini,
  // langsung maupun tidak langsung.
  function recipeContains(rootId: string, targetId: string, seen: Set<string> = new Set()): boolean {
    if (seen.has(rootId)) return false;
    seen.add(rootId);
    for (const r of recipes[rootId] ?? []) {
      if (r.ingredientProductId === targetId) return true;
      if (recipeContains(r.ingredientProductId, targetId, seen)) return true;
    }
    return false;
  }

  // Bahan baku = produk yang dibeli, dilacak stoknya, atau punya resep (sub-resep)
  const ingredientOptions = useMemo(
    () => initialProducts.filter((p) => p.isPurchased || p.trackInventory || hasSavedRecipe(p.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [initialProducts, recipes]
  );

  function getIngredientUnit(ingId: string): string {
    if (hasSavedRecipe(ingId)) return "Porsi";
    const ing = initialProducts.find((p) => p.id === ingId);
    const conv = unitConversions[ingId];
    return ing?.unit || conv?.stockUnit?.trim() || "unit";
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
    const ing = initialProducts.find((p) => p.id === ingId);
    if (!ing) return 0;
    const conv = unitConversions[ingId];
    if (conv && conv.conversionFactor > 0) {
      // buyPrice is stored in the purchase unit. Always convert it here so
      // recipes remain correct even when the conversion was added later.
      return ing.buyPrice / conv.conversionFactor;
    }
    // Without a conversion, prefer the actual weighted stock cost and then
    // the latest purchase cost before falling back to the product master.
    const avg = stockAvgCosts[ingId] ?? 0;
    if (avg > 0) return avg;
    const latestPurchase = latestPurchaseCosts[ingId] ?? 0;
    if (latestPurchase > 0) return latestPurchase;
    return ing.buyPrice;
  }

  function getDraft(menuId: string): RecipeIngredient[] {
    if (drafts[menuId]) return drafts[menuId];
    return recipes[menuId] ? recipes[menuId].map((r) => ({ ...r })) : [];
  }

  function setDraft(menuId: string, next: RecipeIngredient[]) {
    setDrafts((prev) => ({ ...prev, [menuId]: next }));
  }

  function toggleExpand(menuId: string) {
    if (expandedId === menuId) {
      setExpandedId(null);
    } else {
      setExpandedId(menuId);
      // init draft from saved
      if (!drafts[menuId]) {
        setDraft(menuId, recipes[menuId] ? recipes[menuId].map((r) => ({ ...r })) : []);
      }
    }
  }

  async function saveRecipe(menuId: string) {
    setSaving(menuId);
    try {
      const draft = getDraft(menuId);
      const clean = draft.filter((r) => r.ingredientProductId && r.qtyPerPortion > 0);
      const nextRecipes = { ...recipes };
      if (clean.length > 0) {
        nextRecipes[menuId] = clean;
      } else {
        delete nextRecipes[menuId];
      }
      const res = await fetch("/api/channel-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipes: nextRecipes }),
      });
      if (!res.ok) throw new Error("Gagal menyimpan");
      setRecipes(nextRecipes);
      setDrafts((prev) => { const n = { ...prev }; delete n[menuId]; return n; });
      setSavedMsg(menuId);
      setTimeout(() => setSavedMsg(null), 2000);
    } catch (e) {
      alert("Gagal menyimpan resep: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setSaving(null);
    }
  }

  function isDirty(menuId: string): boolean {
    if (!drafts[menuId]) return false;
    const saved = JSON.stringify(recipes[menuId] ?? []);
    const draft = JSON.stringify(drafts[menuId]);
    return saved !== draft;
  }

  return (
    <div className="max-w-3xl mx-auto px-4 pb-16 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-100 flex items-center justify-center">
            <ChefHat className="w-5 h-5 text-amber-700" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Resep Menu (BOM)</h1>
            <p className="text-xs text-slate-500">Kelola komposisi bahan baku untuk setiap menu</p>
          </div>
        </div>
      </div>

      {/* Info box */}
      <div className="flex gap-2 p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-700">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <p>
          Saat menu terjual di Kasir POS, stok bahan baku di resep ini otomatis terpotong.
          HPP dihitung dari harga beli bahan baku (dengan memperhitungkan konversi satuan beli jika ada).
        </p>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari menu..."
          className="w-full pl-9 pr-3 py-2.5 bg-white border border-slate-200 rounded-xl text-sm shadow-sm"
        />
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3 text-center text-xs">
        <div className="p-3 bg-white border border-slate-200 rounded-xl">
          <div className="text-2xl font-bold text-slate-900">{menuItems.length}</div>
          <div className="text-slate-500 mt-0.5">Total Menu</div>
        </div>
        <div className="p-3 bg-white border border-slate-200 rounded-xl">
          <div className="text-2xl font-bold text-amber-600">
            {menuItems.filter((m) => (recipes[m.id]?.length ?? 0) > 0).length}
          </div>
          <div className="text-slate-500 mt-0.5">Sudah Ada Resep</div>
        </div>
        <div className="p-3 bg-white border border-slate-200 rounded-xl">
          <div className="text-2xl font-bold text-slate-400">
            {menuItems.filter((m) => (recipes[m.id]?.length ?? 0) === 0).length}
          </div>
          <div className="text-slate-500 mt-0.5">Belum Ada Resep</div>
        </div>
      </div>

      {/* Menu List */}
      {menuItems.length === 0 ? (
        <div className="text-center py-12 text-slate-400 text-sm">
          {search ? "Menu tidak ditemukan" : "Belum ada produk dengan status dijual (isSold)."}
        </div>
      ) : (
        <div className="space-y-2">
          {menuItems.map((menu) => {
            const recipe = recipes[menu.id] ?? [];
            const draft = getDraft(menu.id);
            const isOpen = expandedId === menu.id;
            const hasRecipe = recipe.length > 0;

            // HPP simulasi dari draft saat terbuka, dari recipe saat tutup
            const activeDraft = isOpen ? draft : recipe;
            const totalHPP = activeDraft.reduce(
              (s, r) => s + getIngredientUnitCost(r.ingredientProductId) * (Number(r.qtyPerPortion) || 0),
              0
            );
            const margin = menu.sellPrice - totalHPP;

            return (
              <div
                key={menu.id}
                className={`bg-white border rounded-xl overflow-hidden transition-all ${
                  isOpen ? "border-amber-300 shadow-md" : "border-slate-200 hover:border-slate-300"
                }`}
              >
                {/* Row header */}
                <button
                  type="button"
                  onClick={() => toggleExpand(menu.id)}
                  className="w-full flex items-center gap-3 p-3.5 text-left"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-slate-900 text-sm truncate">{menu.name}</span>
                      {hasRecipe && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-700 rounded-full">
                          {recipe.length} bahan
                        </span>
                      )}
                      {isDirty(menu.id) && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-blue-100 text-blue-700 rounded-full">
                          Belum disimpan
                        </span>
                      )}
                      {savedMsg === menu.id && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-green-100 text-green-700 rounded-full">
                          ✓ Tersimpan
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 mt-0.5 text-xs text-slate-500">
                      {menu.isSold ? (
                        <span>Harga jual: {money(menu.sellPrice)}</span>
                      ) : (
                        <span className="font-semibold text-amber-700">Resep dasar</span>
                      )}
                      {hasRecipe && (
                        <>
                          <span>HPP: {money(Math.round(totalHPP))}</span>
                          {menu.isSold && (
                            <span className={margin >= 0 ? "text-emerald-600 font-semibold" : "text-rose-600 font-semibold"}>
                              Laba: {money(Math.round(margin))}
                            </span>
                          )}
                        </>
                      )}
                      {!hasRecipe && (
                        <span className="text-slate-400 italic">Belum ada resep</span>
                      )}
                    </div>
                  </div>
                  {isOpen ? (
                    <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </button>

                {/* Expanded recipe editor */}
                {isOpen && (
                  <div className="border-t border-amber-100 p-4 space-y-3 bg-amber-50/40">
                    {/* Ingredient rows */}
                    <div className="space-y-2">
                      {draft.map((row, idx) => {
                        const ing = initialProducts.find((p) => p.id === row.ingredientProductId);
                        const unitCost = getIngredientUnitCost(row.ingredientProductId);
                        const lineCost = unitCost * (Number(row.qtyPerPortion) || 0);
                        const conv = unitConversions[row.ingredientProductId];
                        return (
                          <div
                            key={idx}
                            className="p-3 rounded-xl bg-white border border-slate-200 flex flex-wrap sm:flex-nowrap items-center gap-2"
                          >
                            {/* Pilih bahan */}
                            <select
                              value={row.ingredientProductId}
                              onChange={(e) =>
                                setDraft(
                                  menu.id,
                                  draft.map((r, i) =>
                                    i === idx ? { ...r, ingredientProductId: e.target.value } : r
                                  )
                                )
                              }
                              className="flex-1 min-w-[150px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-medium"
                            >
                              <option value="">-- Pilih Bahan Baku --</option>
                              {ingredientOptions
                                .filter((opt) => opt.id !== menu.id && !recipeContains(opt.id, menu.id))
                                .map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.name} ({hasSavedRecipe(opt.id) ? "Resep" : getIngredientUnit(opt.id)})
                                  </option>
                                ))}
                            </select>

                            {/* Qty */}
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={row.qtyPerPortion || ""}
                                onChange={(e) =>
                                  setDraft(
                                    menu.id,
                                    draft.map((r, i) =>
                                      i === idx ? { ...r, qtyPerPortion: Number(e.target.value) } : r
                                    )
                                  )
                                }
                                placeholder="Qty"
                                className="w-20 px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-right"
                              />
                              <span className="text-xs font-medium text-slate-600 w-16 truncate" title={getIngredientUnit(row.ingredientProductId)}>
                                {ing ? getIngredientUnit(ing.id) : "unit"}
                              </span>
                            </div>

                            {/* Line cost + konversi info */}
                            <div className="text-right text-xs space-y-0.5 min-w-[90px]">
                              <div className="font-semibold text-slate-700">{money(Math.round(lineCost))}</div>
                              {(conv || (ing && hasSavedRecipe(ing.id))) && ing && (
                                <div className="text-[10px] text-purple-600">
                                  HPP/{getIngredientUnit(ing.id)}: {money(Math.round(unitCost))}
                                </div>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                setDraft(
                                  menu.id,
                                  draft.filter((_, i) => i !== idx)
                                )
                              }
                              className="p-1.5 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        );
                      })}

                      {draft.length === 0 && (
                        <div className="p-5 rounded-xl border border-dashed border-slate-300 text-center text-xs text-slate-400">
                          Belum ada bahan baku. Klik &ldquo;+ Tambah Bahan&rdquo; di bawah.
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setDraft(menu.id, [
                            ...draft,
                            { ingredientProductId: ingredientOptions[0]?.id || "", qtyPerPortion: 1 },
                          ])
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold hover:bg-amber-100"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Tambah Bahan Baku
                      </button>
                    </div>

                    {/* HPP Summary */}
                    {draft.length > 0 && (
                      <div className="p-3.5 rounded-xl bg-slate-900 text-white text-xs space-y-1.5">
                        <div className="flex justify-between text-slate-300">
                          <span>Estimasi HPP Modal / Porsi</span>
                          <span className="font-bold text-white">
                            {money(
                              Math.round(
                                draft.reduce(
                                  (s, r) =>
                                    s + getIngredientUnitCost(r.ingredientProductId) * (Number(r.qtyPerPortion) || 0),
                                  0
                                )
                              )
                            )}
                          </span>
                        </div>
                        {menu.isSold ? (
                          <>
                            <div className="flex justify-between text-slate-300">
                              <span>Harga Jual Normal</span>
                              <span className="font-bold text-white">{money(menu.sellPrice)}</span>
                            </div>
                            <div className="flex justify-between pt-1.5 border-t border-slate-700 font-bold text-sm">
                          <span>Estimasi Laba Kotor</span>
                          <span
                            className={
                              draft.reduce(
                                (s, r) =>
                                  s + getIngredientUnitCost(r.ingredientProductId) * (Number(r.qtyPerPortion) || 0),
                                0
                              ) <= menu.sellPrice
                                ? "text-emerald-400"
                                : "text-rose-400"
                            }
                          >
                            {money(
                              Math.round(
                                menu.sellPrice -
                                  draft.reduce(
                                    (s, r) =>
                                      s +
                                      getIngredientUnitCost(r.ingredientProductId) * (Number(r.qtyPerPortion) || 0),
                                    0
                                  )
                              )
                            )}
                          </span>
                            </div>
                          </>
                        ) : (
                          <div className="pt-1.5 border-t border-slate-700 text-slate-400">
                            Resep dasar — tidak dijual, dipakai sebagai bahan di menu/paket lain.
                          </div>
                        )}
                      </div>
                    )}

                    {/* Save button */}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={saving === menu.id}
                        onClick={() => saveRecipe(menu.id)}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-xl hover:bg-blue-700 disabled:opacity-50"
                      >
                        <Save className="w-4 h-4" />
                        {saving === menu.id ? "Menyimpan..." : "Simpan Resep"}
                      </button>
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
