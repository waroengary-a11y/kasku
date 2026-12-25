// Ringkasan + status Inventori — logika murni.
// Total unit TIDAK dijumlah lintas satuan (Pcs+Gram+liter tidak
// bermakna). Ringkasan memakai jumlah item dan statusnya.
export type StockStatus = "minus" | "habis" | "low" | "ok";

export function stockStatus(qty: number, minStock = 0): StockStatus {
  if (qty < 0) return "minus";
  if (qty === 0) return "habis";
  // Low hanya bila batas minimum memang diatur user.
  if (minStock > 0 && qty <= minStock) return "low";
  return "ok";
}

export function summarizeStocks(
  rows: ReadonlyArray<{ qtyOnHand: number; avgCost: number; minStock?: number }>,
) {
  let totalValue = 0, minus = 0, habis = 0, low = 0;
  for (const r of rows) {
    totalValue += r.qtyOnHand * r.avgCost;
    const s = stockStatus(r.qtyOnHand, r.minStock ?? 0);
    if (s === "minus") minus++;
    else if (s === "habis") habis++;
    else if (s === "low") low++;
  }
  return { itemCount: rows.length, totalValue, minus, habis, low, habisMinus: minus + habis };
}

// avgCost tersimpan salah satuan: nilainya per satuan BELI (mis. per
// Kg) padahal stok per satuan stok (Pcs). Tanda: faktor konversi > 1
// dan avgCost >= harga beli master per satuan beli — HPP per Pcs
// tidak mungkin menyamai/melebihi harga per Kg.
export function correctStockUnitCost(avgCost: number, buyPrice: number, factor: number, latestPurchaseCost = 0): { cost: number; corrected: boolean } {
  if (!(avgCost > 0) || !(factor > 1)) return { cost: avgCost, corrected: false };
  if (buyPrice > 0 && avgCost >= buyPrice) return { cost: avgCost / factor, corrected: true };
  // Tercampur rata-rata tertimbang (AYAM 51.504/Pcs): di bawah
  // buyPrice tapi jauh di atas jangkar per satuan stok.
  const anchor = latestPurchaseCost > 0 ? latestPurchaseCost : buyPrice > 0 ? buyPrice / factor : 0;
  if (anchor > 0 && avgCost > anchor * 3 && avgCost / factor <= anchor * 3) {
    return { cost: avgCost / factor, corrected: true };
  }
  return { cost: avgCost, corrected: false };
}

// Rata-rata baru sesudah stok bertambah. Stok lama negatif/habis
// tidak ikut menimbang (rumus lama meledak melewati kedua harga).
export function weightedAvgAfterIncrease(prevQty: number, prevAvg: number, addQty: number, addCost: number): number {
  if (addQty <= 0) return prevAvg || addCost;
  if (prevQty <= 0 || prevAvg <= 0) return addCost;
  return (prevQty * prevAvg + addQty * addCost) / (prevQty + addQty);
}
