// Uji logika kumpulan Penjualan per channel per tanggal.
// Jalankan: npx tsx scripts/test-sales-groups.ts
import assert from "node:assert";
import { buildSalesGroups, normalizeSalesGroupDate } from "../src/lib/sales-groups-core";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

check("total per channel + rincian Tunai/QRIS offline", () => {
  const r = buildSalesGroups(
    "2026-12-20",
    [
      { channelId: "offline", total: 300000, count: 12 },
      { channelId: "gofood", total: 150000, count: 5 },
    ],
    [
      { channelId: "offline", method: "Tunai", total: 200000, count: 9 },
      { channelId: "offline", method: "QRIS", total: 100000, count: 3 },
    ],
    { total: 50000, count: 1 },
  );
  const offline = r.groups.find((g) => g.channelId === "offline")!;
  assert.equal(offline.total, 300000);
  assert.equal(offline.count, 12);
  assert.deepEqual(
    offline.methods.map((m) => [m.method, m.total]),
    [["Tunai", 200000], ["QRIS", 100000]],
  );
  const gofood = r.groups.find((g) => g.channelId === "gofood")!;
  assert.equal(gofood.total, 150000);
  // Online tanpa baris Payment: rincian = nama channel.
  assert.deepEqual(gofood.methods, [{ method: "GoFood", total: 150000, count: 5 }]);
  assert.equal(r.grandTotal, 500000);
  assert.equal(r.grandCount, 18);
});

check("manual terpisah, tidak masuk total channel POS", () => {
  const r = buildSalesGroups("2026-12-20", [], [], { total: 75000, count: 2 });
  for (const g of r.groups.filter((g) => g.channelId !== "manual")) {
    assert.equal(g.total, 0);
    assert.equal(g.count, 0);
  }
  const manual = r.groups.find((g) => g.channelId === "manual")!;
  assert.equal(manual.total, 75000);
  assert.equal(manual.count, 2);
});

check("kosong = semua grup 0, empat channel selalu tampil", () => {
  const r = buildSalesGroups("2026-12-20", [], [], { total: 0, count: 0 });
  assert.deepEqual(
    r.groups.map((g) => g.channelId),
    ["offline", "gofood", "grabfood", "shopeefood", "manual"],
  );
  assert.equal(r.grandTotal, 0);
  assert.equal(r.grandCount, 0);
});

check("tanggal tidak sah jatuh ke hari ini WIB", () => {
  assert.match(normalizeSalesGroupDate("bukan-tanggal"), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(normalizeSalesGroupDate("2026-12-20"), "2026-12-20");
});

console.log(`\n${passed} tes lolos`);
