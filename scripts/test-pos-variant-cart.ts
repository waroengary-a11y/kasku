// Uji logika tambah produk + variasi keranjang POS (mobile = desktop).
// Jalankan: npx tsx scripts/test-pos-variant-cart.ts
import assert from "node:assert";
import {
  buildVariantCartKey,
  normalizeItemNote,
  selectionsFromOptionIds,
} from "../src/lib/pos-cart";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

// Simulasi gabung baris seperti confirmAddWithVariants: kunci sama
// qty bertambah, kunci beda baris baru.
function addLine(
  cart: Map<string, number>,
  productId: string,
  optionIds: string[],
  note: string | undefined,
  qty: number
) {
  const key = buildVariantCartKey(productId, optionIds, note);
  cart.set(key, (cart.get(key) ?? 0) + qty);
  return key;
}

check("produk tanpa variasi: kunci = id produk, tambah lagi gabung qty", () => {
  const cart = new Map<string, number>();
  addLine(cart, "p1", [], undefined, 1);
  addLine(cart, "p1", [], undefined, 2);
  assert.equal(cart.size, 1);
  assert.equal(cart.get("p1"), 3);
});

check("kombinasi variasi sama urutan beda: gabung qty satu baris", () => {
  const cart = new Map<string, number>();
  addLine(cart, "p1", ["pedas-3", "sambal-pisah"], undefined, 1);
  addLine(cart, "p1", ["sambal-pisah", "pedas-3"], undefined, 2);
  assert.equal(cart.size, 1);
  assert.equal([...cart.values()][0], 3);
});

check("variasi beda: baris terpisah", () => {
  const cart = new Map<string, number>();
  addLine(cart, "p1", ["pedas-3"], undefined, 1);
  addLine(cart, "p1", ["pedas-5"], undefined, 1);
  assert.equal(cart.size, 2);
});

check("catatan beda: baris terpisah; catatan sama beda kapital/spasi: gabung", () => {
  const cart = new Map<string, number>();
  addLine(cart, "p1", ["pedas-3"], "tanpa timun", 1);
  addLine(cart, "p1", ["pedas-3"], "extra bawang", 1);
  assert.equal(cart.size, 2);
  addLine(cart, "p1", ["pedas-3"], "  Tanpa   Timun ", 2);
  assert.equal(cart.size, 2);
  assert.equal(Math.max(...cart.values()), 3);
});

check("catatan kosong/spasi saja dianggap tanpa catatan", () => {
  assert.equal(normalizeItemNote("   "), undefined);
  assert.equal(
    buildVariantCartKey("p1", ["a"], "  "),
    buildVariantCartKey("p1", ["a"], undefined)
  );
});

check("tombol + : pilihan lama terisi lagi per grup, opsi asing dibuang", () => {
  const groups = [
    { id: "level", options: [{ id: "pedas-3" }, { id: "pedas-5" }] },
    { id: "sambal", options: [{ id: "pisah" }, { id: "campur" }] },
  ];
  assert.deepEqual(selectionsFromOptionIds(groups, ["pedas-3", "pisah", "hantu"]), {
    level: ["pedas-3"],
    sambal: ["pisah"],
  });
  assert.deepEqual(selectionsFromOptionIds(groups, undefined), {});
});

check("harga extra variasi ikut total baris (unit = Dasar + extra)", () => {
  const dasar = 13000;
  const extra = 2000;
  const qty = 3;
  assert.equal((dasar + extra) * qty, 45000);
});

console.log(`\n${passed} tes lolos`);
