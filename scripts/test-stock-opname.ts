// Uji Input Stok Real: selisih, hanya berubah, jurnal seimbang.
// Jalankan: npx tsx scripts/test-stock-opname.ts
import assert from "node:assert";
import { computeOpnameLines, opnameJournalLines } from "../src/lib/stock-opname-core";

let passed = 0;
function check(name: string, fn: () => void) { fn(); passed++; console.log(`ok - ${name}`); }

const system = new Map([
  ["ayam", { qty: 100, unitCost: 7000 }],
  ["minyak", { qty: 50, unitCost: 9000 }],
  ["sambal", { qty: 2000, unitCost: 30 }],
]);

check("hanya baris berubah yang disimpan", () => {
  const lines = computeOpnameLines(
    [
      { productId: "ayam", realQty: 100 },
      { productId: "minyak", realQty: 48, reason: "susut" },
    ],
    system,
  );
  assert.equal(lines.length, 1);
  assert.equal(lines[0].diffQty, -2);
  assert.equal(lines[0].diffValue, -18000);
});

check("selisih lebih dan kurang + alasan", () => {
  const lines = computeOpnameLines(
    [
      { productId: "ayam", realQty: 105, reason: "salah-catat", note: "pembelian belum catat" },
      { productId: "sambal", realQty: 1800, reason: "rusak" },
    ],
    system,
  );
  assert.equal(lines[0].diffValue, 35000);
  assert.equal(lines[1].diffValue, -6000);
  assert.equal(lines[1].reason, "rusak");
});

check("jurnal seimbang bruto tambah+k kurang", () => {
  const lines = computeOpnameLines(
    [
      { productId: "ayam", realQty: 105 },
      { productId: "minyak", realQty: 48 },
    ],
    system,
  );
  const journal = opnameJournalLines(lines, "inv", "cogs");
  const debit = journal.reduce((s, l) => s + l.debit, 0);
  const credit = journal.reduce((s, l) => s + l.credit, 0);
  assert.equal(debit, credit);
  assert.equal(debit, 35000 + 18000);
});

check("stok real negatif ditolak, produk asing ditolak, duplikat diabaikan", () => {
  assert.throws(() => computeOpnameLines([{ productId: "ayam", realQty: -1 }], system));
  assert.throws(() => computeOpnameLines([{ productId: "x", realQty: 1 }], system));
  const lines = computeOpnameLines(
    [{ productId: "ayam", realQty: 90 }, { productId: "ayam", realQty: 80 }],
    system,
  );
  assert.equal(lines.length, 1);
  assert.equal(lines[0].realQty, 90);
});

console.log(`${passed} tes lolos`);
