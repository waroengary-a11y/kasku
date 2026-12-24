// Uji logika tanggal transaksi Kasir pilihan Owner.
// Jalankan: npx tsx scripts/test-pos-transaction-date.ts
import assert from "node:assert";
import { resolvePosTransactionDate } from "../src/lib/pos-transaction-date";
import { jakartaToday } from "../src/lib/cash-bank-core";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

// 25 Des 2026 00:34 WIB = 24 Des 2026 17:34 UTC.
const now = new Date("2026-12-24T17:34:00.000Z");

check("default tanpa tanggal = hari ini WIB, instan sekarang", () => {
  const r = resolvePosTransactionDate({ isOwner: true, now });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.dateOnly, "2026-12-25");
    assert.equal(r.date.getTime(), now.getTime());
    assert.equal(r.isBackdated, false);
  }
});

check("owner tanggal lampau tersimpan di tanggal itu, jam WIB sama", () => {
  const r = resolvePosTransactionDate({ transDate: "2026-12-20", isOwner: true, now });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.dateOnly, "2026-12-20");
    assert.equal(jakartaToday(r.date), "2026-12-20");
    assert.equal(r.date.toISOString(), "2026-12-19T17:34:00.000Z");
    assert.equal(r.isBackdated, true);
  }
});

check("owner tanggal hari ini = instan sekarang", () => {
  const r = resolvePosTransactionDate({ transDate: "2026-12-25", isOwner: true, now });
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.date.getTime(), now.getTime());
});

check("non-owner mengirim tanggal ditolak 403", () => {
  const r = resolvePosTransactionDate({ transDate: "2026-12-20", isOwner: false, now });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.status, 403);
});

check("non-owner tanpa tanggal jalan seperti biasa", () => {
  const r = resolvePosTransactionDate({ isOwner: false, now });
  assert.equal(r.ok, true);
});

check("masa depan ditolak 400", () => {
  const r = resolvePosTransactionDate({ transDate: "2026-12-26", isOwner: true, now });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.status, 400);
});

check("format/tanggal kalender tidak sah ditolak", () => {
  for (const bad of ["20-12-2026", "2026-02-30", "kemarin", "2026-13-01"]) {
    const r = resolvePosTransactionDate({ transDate: bad, isOwner: true, now });
    assert.equal(r.ok, false, bad);
  }
});

check("batas tengah malam WIB: 06:59 WIB masih tanggal Jakarta yang sama", () => {
  // 24 Des 23:59 UTC = 25 Des 06:59 WIB.
  const r = resolvePosTransactionDate({
    transDate: "2026-12-24",
    isOwner: true,
    now: new Date("2026-12-24T23:59:00.000Z"),
  });
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(jakartaToday(r.date), "2026-12-24");
});

console.log(`\n${passed} tes lolos`);
