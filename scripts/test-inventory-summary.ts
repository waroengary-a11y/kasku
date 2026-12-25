import assert from "node:assert";
import { stockStatus, summarizeStocks, correctStockUnitCost, weightedAvgAfterIncrease } from "../src/lib/inventory-summary-core";
let n = 0; const check = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
check("status minus/habis/low hanya bila min diatur", () => {
  assert.equal(stockStatus(-5250, 0), "minus");
  assert.equal(stockStatus(0, 0), "habis");
  assert.equal(stockStatus(5, 0), "ok");
  assert.equal(stockStatus(5, 10), "low");
  assert.equal(stockStatus(133, 50), "ok");
});
check("ringkasan screenshot: nilai = jumlah baris, tanpa total unit campur", () => {
  const s = summarizeStocks([
    { qtyOnHand: 133, avgCost: 68323 / 8, minStock: 50 },
    { qtyOnHand: 0, avgCost: 0 },
    { qtyOnHand: -5250, avgCost: 16 },
  ]);
  assert.equal(s.itemCount, 3);
  assert.equal(s.habisMinus, 2);
  assert.equal(s.low, 0);
  assert.equal(Math.round(s.totalValue), Math.round(133 * 68323 / 8 - 84000));
});
check("AYAM HPP per Kg tersimpan sebagai per Pcs dikoreksi /8", () => {
  const r = correctStockUnitCost(68323, 68323, 8);
  assert.equal(r.corrected, true);
  assert.equal(Math.round(r.cost), 8540);
  assert.equal(Math.round(133 * r.cost), 1135870);
  assert.equal(correctStockUnitCost(8540, 68323, 8).corrected, false);
});
check("AYAM tercampur rata-rata 51.504/Pcs dikoreksi", () => {
  const r = correctStockUnitCost(51504, 68323, 8);
  assert.equal(r.corrected, true);
  assert.equal(r.cost, 6438);
  assert.equal(correctStockUnitCost(51504, 68323, 8, 8540).cost, 6438);
  assert.equal(correctStockUnitCost(9000, 68323, 8).corrected, false);
});
check("opname dari stok negatif tidak meledakkan HPP", () => {
  assert.equal(weightedAvgAfterIncrease(-1000, 5000, 1133, 8540), 8540);
  assert.equal(weightedAvgAfterIncrease(0, 0, 133, 8540), 8540);
  assert.equal(Math.round(weightedAvgAfterIncrease(100, 5000, 33, 8540)), 5878);
});
console.log(`${n} tes lolos`);
