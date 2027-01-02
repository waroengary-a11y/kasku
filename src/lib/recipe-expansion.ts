import type { RecipeIngredient } from "./channel-settings";

// ============================================================
// Ekspansi resep/BOM bertingkat (paket) + prioritas biaya HPP.
// Modul MURNI (tanpa DB / prisma) — aman dipakai route server,
// lib D1, dan client component (Resep/Products).
// ============================================================

/** Batas aman kedalaman rantai resep (Paket -> Menu -> Bahan ...). */
export const MAX_RECIPE_DEPTH = 10;

export type RecipeMap = Record<string, RecipeIngredient[] | undefined>;

/**
 * Urai daftar item (productId + qty) menjadi peta productId DAUN ->
 * total qty, mengikuti resep secara rekursif:
 * - Produk dengan resep non-kosong selalu diurai ke komponennya
 *   (berlaku juga untuk menu/paket yang trackInventory=false).
 * - Produk tanpa resep adalah daun (dikembalikan apa adanya).
 * - qtyPerPortion dikalikan sepanjang rantai.
 * - Proteksi siklus: komponen yang sudah ada di rantai kunjungan
 *   cabang ini dihentikan (tidak dihitung, tidak infinite loop).
 * - Melewati MAX_RECIPE_DEPTH: produk diperlakukan sebagai daun
 *   agar pemotongan tidak hilang total.
 */
export function expandRecipeItems(
  items: ReadonlyArray<{ productId?: string | null; qty: unknown }>,
  recipes: RecipeMap,
): Map<string, number> {
  const leaves = new Map<string, number>();

  const visit = (productId: string, qty: number, path: ReadonlySet<string>, depth: number) => {
    if (!productId || !(qty > 0)) return;
    const recipe = recipes[productId];
    if (!recipe?.length || depth >= MAX_RECIPE_DEPTH) {
      leaves.set(productId, (leaves.get(productId) ?? 0) + qty);
      return;
    }
    const nextPath = new Set(path).add(productId);
    for (const ing of recipe) {
      const childId = ing.ingredientProductId;
      if (!childId || nextPath.has(childId)) continue; // cabang siklik: berhenti
      const childQty = qty * (Number(ing.qtyPerPortion) || 0);
      if (childQty > 0) visit(childId, childQty, nextPath, depth + 1);
    }
  };

  for (const item of items) {
    if (!item.productId) continue;
    visit(item.productId, Number(item.qty) || 0, new Set(), 0);
  }
  return leaves;
}

/**
 * Prioritas biaya per SATUAN STOK untuk HPP:
 * 1) avgCost stok (weighted average, sudah per satuan stok) bila > 0
 * 2) unitCost pembelian (StockMovement PURCHASE) terakhir bila > 0
 *    (juga sudah per satuan stok)
 * 3) master buyPrice / conversionFactor (buyPrice masih per satuan
 *    beli, jadi hanya fallback ini yang dikonversi)
 * Mengembalikan 0 bila tidak ada sumber biaya sama sekali.
 */
export function resolveStockUnitCost(sources: {
  avgCost?: number | null;
  latestPurchaseCost?: number | null;
  buyPrice?: number | null;
  conversionFactor?: number | null;
}): number {
  const buyPrice = Number(sources.buyPrice) || 0;
  const factor = Number(sources.conversionFactor) || 0;
  const latest = Number(sources.latestPurchaseCost) || 0;
  const fixUnit = (cost: number) => sanitizeStockUnitCost(cost, buyPrice, factor, latest);
  const avg = Number(sources.avgCost) || 0;
  if (avg > 0) {
    const fixed = fixUnit(avg);
    // avg tercemar salah satuan: harga pembelian terakhir per
    // satuan stok lebih benar daripada avg tercemar /faktor.
    if (fixed !== avg && latest > 0) return fixUnit(latest);
    return fixed;
  }
  if (latest > 0) return fixUnit(latest);
  return factor > 0 ? buyPrice / factor : buyPrice;
}


/**
 * Koreksi biaya salah satuan (per satuan BELI dipakai per satuan
 * stok), termasuk avgCost yang sudah tercampur rata-rata tertimbang
 * dengan biaya salah satuan (AYAM: 68.323/Kg tercampur jadi
 * 51.504/Pcs — di bawah buyPrice, heuristik lama lolos).
 * Jangkar = harga pembelian terakhir per satuan stok, atau
 * buyPrice/faktor. Biaya > 3x jangkar yang sesudah /faktor masuk
 * akal (<= 3x jangkar) adalah salah satuan.
 */
export function sanitizeStockUnitCost(cost: number, buyPrice: number, factor: number, latestPurchaseCost = 0): number {
  if (!(cost > 0) || !(factor > 1)) return cost;
  if (buyPrice > 0 && cost >= buyPrice) return cost / factor;
  const anchor = latestPurchaseCost > 0 ? latestPurchaseCost : buyPrice > 0 ? buyPrice / factor : 0;
  if (anchor > 0 && cost > anchor * 3 && cost / factor <= anchor * 3) return cost / factor;
  return cost;
}

/**
 * Estimasi HPP 1 unit produk, rekursif mengikuti resep (untuk UI):
 * komponen yang punya resep dihitung dari total HPP resepnya,
 * daun memakai callback `leafUnitCost` (per satuan stok daun).
 * Siklus: cabang siklik menyumbang 0. Kedalaman berlebih: produk
 * diperlakukan sebagai daun.
 */
export function estimateProductCost(
  productId: string,
  recipes: RecipeMap,
  leafUnitCost: (productId: string) => number,
  path: ReadonlySet<string> = new Set(),
  depth = 0,
): number {
  const recipe = recipes[productId];
  if (!recipe?.length || depth >= MAX_RECIPE_DEPTH) {
    return leafUnitCost(productId);
  }
  const nextPath = new Set(path).add(productId);
  let total = 0;
  for (const ing of recipe) {
    const childId = ing.ingredientProductId;
    if (!childId || nextPath.has(childId)) continue;
    const qty = Number(ing.qtyPerPortion) || 0;
    if (qty > 0) total += qty * estimateProductCost(childId, recipes, leafUnitCost, nextPath, depth + 1);
  }
  return total;
}

// Satu fungsi estimasi untuk Produk, Resep dan Pusat Harga.
// Indeks bahan dibuat sekali per perubahan data, bukan per baris menu.
export function catalogCostResolver(
  products: ReadonlyArray<{ id: string; buyPrice: number }>,
  recipes: RecipeMap,
  conversions: Record<string, { conversionFactor: number }>,
  stockAvgCosts: Record<string, number>,
  latestPurchaseCosts: Record<string, number>,
  scale: Record<string, number> = {},
) {
  const master = new Map(products.map(p => [p.id, p.buyPrice] as const));
  const cache = new Map<string, number>();
  function leaf(id: string) {
    return resolveStockUnitCost({
      avgCost: (stockAvgCosts[id] ?? 0) * (scale[id] ?? 1),
      latestPurchaseCost: (latestPurchaseCosts[id] ?? 0) * (scale[id] ?? 1),
      buyPrice: master.get(id),
      conversionFactor: conversions[id]?.conversionFactor,
    });
  }
  return (id: string) => {
    const cached = cache.get(id);
    if (cached !== undefined) return cached;
    const cost = estimateProductCost(id, recipes, leaf);
    cache.set(id, cost);
    return cost;
  };
}
