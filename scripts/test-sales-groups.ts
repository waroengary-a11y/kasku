// Uji logika kumpulan Penjualan per channel dalam rentang tanggal.
// Jalankan: npx tsx scripts/test-sales-groups.ts
import assert from "node:assert";
import {
  buildSalesGroups,
  defaultSalesDateRange,
  formatSalesRangeLabel,
  isWithinSalesRange,
  normalizeSalesDateRange,
  normalizeSalesGroupDate,
  salesPresetRange,
  salesRangeQuery,
} from "../src/lib/sales-groups-core";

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

check("bawaan 1 tahun terakhir dari hari ini WIB", () => {
  // 25 Des 2026 08.46 WIB = 01.46 UTC.
  const now = new Date("2026-12-25T01:46:00Z");
  assert.deepEqual(defaultSalesDateRange(now), { from: "2025-12-25", to: "2026-12-25" });
  assert.deepEqual(salesPresetRange("lastYear", now), { from: "2025-12-25", to: "2026-12-25" });
  // 29 Feb mundur ke 28 Feb.
  assert.deepEqual(defaultSalesDateRange(new Date("2028-02-29T01:00:00Z")), {
    from: "2027-02-28",
    to: "2028-02-29",
  });
});

check("preset rentang", () => {
  const now = new Date("2026-12-25T01:46:00Z"); // Jumat 25 Des 2026 WIB
  assert.deepEqual(salesPresetRange("today", now), { from: "2026-12-25", to: "2026-12-25" });
  assert.deepEqual(salesPresetRange("yesterday", now), { from: "2026-12-24", to: "2026-12-24" });
  assert.deepEqual(salesPresetRange("last7", now), { from: "2026-12-19", to: "2026-12-25" });
  assert.deepEqual(salesPresetRange("month", now), { from: "2026-12-01", to: "2026-12-25" });
  assert.deepEqual(salesPresetRange("all", now), { from: null, to: null });
});

check("normalize rentang: from/to, date lama, all, tanpa parameter", () => {
  const now = new Date("2026-12-25T01:46:00Z");
  assert.deepEqual(normalizeSalesDateRange({ from: "2026-12-01", to: "2026-12-25" }, now), {
    ok: true,
    range: { from: "2026-12-01", to: "2026-12-25" },
  });
  assert.deepEqual(normalizeSalesDateRange({ date: "2026-12-20" }, now), {
    ok: true,
    range: { from: "2026-12-20", to: "2026-12-20" },
  });
  assert.deepEqual(normalizeSalesDateRange({ all: "1" }, now), {
    ok: true,
    range: { from: null, to: null },
  });
  assert.deepEqual(normalizeSalesDateRange({}, now), {
    ok: true,
    range: { from: "2025-12-25", to: "2026-12-25" },
  });
  // Salah satu batas saja terbuka.
  assert.deepEqual(normalizeSalesDateRange({ from: "2026-12-01" }, now), {
    ok: true,
    range: { from: "2026-12-01", to: null },
  });
});

check("normalize rentang: format salah dan from sesudah to ditolak", () => {
  const bad = normalizeSalesDateRange({ from: "25/12/2026", to: "2026-12-25" });
  assert.equal(bad.ok, false);
  const impossible = normalizeSalesDateRange({ from: "2026-02-30", to: "2026-12-25" });
  assert.equal(impossible.ok, false);
  const reversed = normalizeSalesDateRange({ from: "2026-12-25", to: "2026-12-01" });
  assert.equal(reversed.ok, false);
  if (!reversed.ok) assert.match(reversed.error, /tidak boleh sesudah/);
  const badDate = normalizeSalesDateRange({ date: "bukan-tanggal" });
  assert.equal(badDate.ok, false);
});

check("label rentang gaya Kledo + query + keanggotaan rentang", () => {
  assert.equal(
    formatSalesRangeLabel({ from: "2025-12-25", to: "2026-12-25" }),
    "25/12/2025 → 25/12/2026",
  );
  assert.equal(formatSalesRangeLabel({ from: null, to: null }), "Semua Tanggal");
  assert.equal(salesRangeQuery({ from: null, to: null }), "all=1");
  assert.equal(
    salesRangeQuery({ from: "2026-12-01", to: "2026-12-25" }),
    "from=2026-12-01&to=2026-12-25",
  );
  assert.equal(isWithinSalesRange("2026-12-01", { from: "2026-12-01", to: "2026-12-25" }), true);
  assert.equal(isWithinSalesRange("2026-11-30", { from: "2026-12-01", to: "2026-12-25" }), false);
  assert.equal(isWithinSalesRange("2020-01-01", { from: null, to: null }), true);
});

check("hasil grup menyertakan from/to, date=from kompatibel", () => {
  const r = buildSalesGroups({ from: "2026-12-01", to: "2026-12-25" }, [], [], { total: 0, count: 0 });
  assert.equal(r.from, "2026-12-01");
  assert.equal(r.to, "2026-12-25");
  assert.equal(r.date, "2026-12-01");
});

console.log(`\n${passed} tes lolos`);
