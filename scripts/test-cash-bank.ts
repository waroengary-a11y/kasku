// Uji logika murni Kas & Bank (src/lib/cash-bank-core.ts):
// saldo berjalan + cursor keyset + transisi setor + pilih akun.
// Jalankan: npx tsx scripts/test-cash-bank.ts
import assert from "node:assert";
import {
  amountInOut,
  canConfirmDeposit,
  computeRunningBalances,
  decodeCursor,
  depositAgeDays,
  EMPTY_MOVEMENT_SUMMARY,
  endOfRangeBalance,
  encodeCursor,
  isValidDateOnly,
  isWithinJakartaRange,
  jakartaRangeBounds,
  jakartaToday,
  netMovement,
  presetDateRange,
  pickFromAccount,
  pickOwnerAccount,
  sourceLabel,
  summarizeMovementAggregates,
} from "../src/lib/cash-bank-core";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

// --- Label sumber ---
check("sourceLabel semua tipe + fallback", () => {
  assert.equal(sourceLabel("INVOICE"), "Penjualan");
  assert.equal(sourceLabel("BILL"), "Pembelian");
  assert.equal(sourceLabel("EXPENSE"), "Biaya");
  assert.equal(sourceLabel("TRANSFER"), "Transfer/Setor");
  assert.equal(sourceLabel("PAYMENT"), "Pembayaran");
  assert.equal(sourceLabel("OPENING_BALANCE"), "Saldo Awal");
  assert.equal(sourceLabel("MANUAL"), "Manual");
  assert.equal(sourceLabel("DEPRECIATION"), "Penyusutan");
  assert.equal(sourceLabel("POS"), "POS");
});

// --- Masuk/keluar per normalBalance ---
check("amountInOut DEBIT vs CREDIT (kartu kredit)", () => {
  assert.deepEqual(amountInOut("DEBIT", 100, 0), { amountIn: 100, amountOut: 0 });
  assert.deepEqual(amountInOut("DEBIT", 0, 40), { amountIn: 0, amountOut: 40 });
  // Kartu kredit: belanja (credit) = masuk/utang naik, lunas (debit) = keluar.
  assert.deepEqual(amountInOut("CREDIT", 0, 100), { amountIn: 100, amountOut: 0 });
  assert.deepEqual(amountInOut("CREDIT", 40, 0), { amountIn: 0, amountOut: 40 });
  assert.equal(netMovement("DEBIT", 100, 40), 60);
  assert.equal(netMovement("CREDIT", 40, 100), 60);
});

// --- Saldo berjalan satu akun, 2 halaman ---
// Riwayat kas (terbaru dulu): +50 (saldo 150), -30 (100), +80 (130),
// saldo awal 50. Saldo sekarang 150.
check("running balance halaman 1 + cursor -> halaman 2", () => {
  const rows = [
    { accountId: "kas", normalBalance: "DEBIT", debit: 50, credit: 0 },
    { accountId: "kas", normalBalance: "DEBIT", debit: 0, credit: 30 },
    { accountId: "kas", normalBalance: "DEBIT", debit: 80, credit: 0 },
  ];
  const page1 = computeRunningBalances(rows.slice(0, 2), { kas: 150 }, () => 0);
  assert.deepEqual(page1.running, [150, 100]);
  assert.deepEqual(page1.nextStartBalances, { kas: 130 });

  const cursor = decodeCursor(
    encodeCursor({
      transDate: "2026-12-20T00:00:00.000+00:00",
      createdAt: "2026-12-20T01:00:00.000+00:00",
      id: "line2",
      balances: page1.nextStartBalances,
    })
  );
  assert.ok(cursor);
  assert.equal(cursor.id, "line2");
  assert.deepEqual(cursor.balances, { kas: 130 });

  const page2 = computeRunningBalances(rows.slice(2), cursor.balances, () => 0);
  assert.deepEqual(page2.running, [130]);
  assert.deepEqual(page2.nextStartBalances, { kas: 50 }); // saldo awal
});

// --- Mode semua akun: akun baru muncul di halaman dalam ---
check("running multi-akun + fallback akun baru", () => {
  const rows = [
    { accountId: "kas", normalBalance: "DEBIT", debit: 50, credit: 0 },
    { accountId: "bank", normalBalance: "DEBIT", debit: 0, credit: 20 },
    { accountId: "kas", normalBalance: "DEBIT", debit: 0, credit: 10 },
    { accountId: "cc", normalBalance: "CREDIT", debit: 0, credit: 70 },
  ];
  // Halaman cursor: kas start dari cursor, bank/cc belum pernah
  // muncul -> fallback (saldo sekarang - mutasi lebih baru).
  const fallback: Record<string, number> = { bank: 500, cc: 70 };
  const { running, nextStartBalances } = computeRunningBalances(
    rows,
    { kas: 150 },
    (id) => fallback[id] ?? 0
  );
  assert.deepEqual(running, [150, 500, 100, 70]);
  assert.deepEqual(nextStartBalances, { kas: 110, bank: 520, cc: 0 });
});

// --- Cursor rusak ---
check("decodeCursor menolak sampah", () => {
  assert.equal(decodeCursor(null), null);
  assert.equal(decodeCursor(""), null);
  assert.equal(decodeCursor("bukan-base64!!!"), null);
  assert.equal(decodeCursor(encodeCursor({ transDate: "x", createdAt: "y", id: "z", balances: {} }))?.id, "z");
});

// --- Transisi setor ---
check("canConfirmDeposit hanya MENUNGGU", () => {
  assert.equal(canConfirmDeposit("MENUNGGU"), true);
  assert.equal(canConfirmDeposit("DITERIMA"), false);
  assert.equal(canConfirmDeposit("DITOLAK"), false);
});

// --- Pilih akun tujuan/asal ---
check("pickOwnerAccount: Kas Tunai Owner didahulukan", () => {
  const accounts = [
    { id: "1", code: "1-1", name: "Kas Tunai" },
    { id: "2", code: "1-2", name: "Kas Owner Cabang" },
    { id: "3", code: "1-3", name: "kas tunai owner" },
  ];
  assert.equal(pickOwnerAccount(accounts)?.id, "3");
  assert.equal(pickOwnerAccount(accounts.slice(0, 2))?.id, "2");
  assert.equal(pickOwnerAccount(accounts.slice(0, 1)), null);
});

check("pickFromAccount: shift aktif > shift terakhir > default, bukan tujuan", () => {
  const accounts = [
    { id: "kas", code: "1-1", name: "Kas Tunai" },
    { id: "bank", code: "1-2", name: "Bank BCA" },
    { id: "owner", code: "1-3", name: "Kas Tunai Owner" },
  ];
  assert.equal(pickFromAccount(accounts, ["bank", "kas", "kas"], "owner")?.id, "bank");
  assert.equal(pickFromAccount(accounts, [null, "kas", "bank"], "owner")?.id, "kas");
  assert.equal(pickFromAccount(accounts, [null, null, "bank"], "owner")?.id, "bank");
  // Kandidat = tujuan dilewati, fallback akun pertama bukan owner.
  assert.equal(pickFromAccount(accounts, ["owner"], "owner")?.id, "kas");
  assert.equal(pickFromAccount([accounts[2]], [null], "owner"), null);
});

check("depositAgeDays", () => {
  const now = new Date("2026-12-22T12:00:00.000Z");
  assert.equal(depositAgeDays("2026-12-22T01:00:00.000Z", now), 0);
  assert.equal(depositAgeDays("2026-12-20T12:00:00.000Z", now), 2);
  assert.equal(depositAgeDays("bukan-tanggal", now), 0);
});


// --- Filter tanggal Jakarta ---
check("batas rentang WIB: 00:00 WIB = 17:00 UTC hari sebelumnya", () => {
  const { startText, endExclusiveText } = jakartaRangeBounds({ from: "2026-12-23", to: "2026-12-23" });
  assert.equal(startText, "2026-12-22T17:00:00.000+00:00");
  assert.equal(endExclusiveText, "2026-12-23T17:00:00.000+00:00");
  // 23:59 WIB 23 Des masuk, 00:00 WIB 24 Des tidak, 00:30 WIB 23 Des masuk
  // (UTC-nya masih 22 Des — jangan geser hari).
  assert.equal(isWithinJakartaRange("2026-12-23T16:59:59.000Z", { from: "2026-12-23", to: "2026-12-23" }), true);
  assert.equal(isWithinJakartaRange("2026-12-23T17:00:00.000Z", { from: "2026-12-23", to: "2026-12-23" }), false);
  assert.equal(isWithinJakartaRange("2026-12-22T17:30:00.000Z", { from: "2026-12-23", to: "2026-12-23" }), true);
  assert.equal(isWithinJakartaRange("2026-12-22T16:59:59.000Z", { from: "2026-12-23", to: "2026-12-23" }), false);
});

check("preset tanggal dari tanggal Jakarta, bukan UTC", () => {
  // 2026-12-23 01:00 WIB = 2026-12-22 18:00 UTC.
  const now = new Date("2026-12-22T18:00:00.000Z");
  assert.equal(jakartaToday(now), "2026-12-23");
  assert.deepEqual(presetDateRange("today", now), { from: "2026-12-23", to: "2026-12-23" });
  assert.deepEqual(presetDateRange("yesterday", now), { from: "2026-12-22", to: "2026-12-22" });
  assert.deepEqual(presetDateRange("last7", now), { from: "2026-12-17", to: "2026-12-23" });
  assert.deepEqual(presetDateRange("month", now), { from: "2026-12-01", to: "2026-12-23" });
  assert.deepEqual(presetDateRange("all", now), { from: null, to: null });
});

check("validasi tanggal kalender", () => {
  assert.equal(isValidDateOnly("2026-02-29"), false); // 2026 bukan kabisat
  assert.equal(isValidDateOnly("2024-02-29"), true);
  assert.equal(isValidDateOnly("23-12-2026"), false);
  assert.equal(isValidDateOnly("2026-13-01"), false);
  assert.equal(isValidDateOnly(null), false);
});

// Rentang lampau + gabung filter akun + paginasi halaman 2.
// Kas: 20 Des +80 (saldo 130), 21 Des -30 (100), 22 Des +50 (150),
// 23 Des +200 (350 = saldo sekarang). Rentang 20-22 Des: baris
// terbaru harus saldo 150 (akhir rentang), BUKAN 350.
check("saldo akhir rentang lampau + halaman 2 + filter akun", () => {
  const all = [
    { accountId: "bank", normalBalance: "DEBIT", debit: 999, credit: 0, at: "2026-12-21T03:00:00.000Z" },
    { accountId: "kas", normalBalance: "DEBIT", debit: 200, credit: 0, at: "2026-12-23T03:00:00.000Z" },
    { accountId: "kas", normalBalance: "DEBIT", debit: 50, credit: 0, at: "2026-12-22T03:00:00.000Z" },
    { accountId: "kas", normalBalance: "DEBIT", debit: 0, credit: 30, at: "2026-12-21T03:00:00.000Z" },
    { accountId: "kas", normalBalance: "DEBIT", debit: 80, credit: 0, at: "2026-12-20T03:00:00.000Z" },
  ];
  const range = { from: "2026-12-20", to: "2026-12-22" };
  const filtered = all.filter(
    (r) => r.accountId === "kas" && isWithinJakartaRange(r.at, range)
  );
  assert.equal(filtered.length, 3);
  // Net sesudah akhir rentang (aggregate server): +200.
  const netAfter = all
    .filter((r) => r.accountId === "kas" && !isWithinJakartaRange(r.at, { from: null, to: range.to }))
    .reduce((sum, r) => sum + netMovement(r.normalBalance, r.debit, r.credit), 0);
  assert.equal(netAfter, 200);
  const startBalance = 350 - netAfter;
  assert.equal(startBalance, 150);
  const page1 = computeRunningBalances(filtered.slice(0, 2), { kas: startBalance }, () => 0);
  assert.deepEqual(page1.running, [150, 100]);
  const cursor = decodeCursor(encodeCursor({
    transDate: "2026-12-21T03:00:00.000+00:00",
    createdAt: "2026-12-21T03:00:00.000+00:00",
    id: "line-21",
    balances: page1.nextStartBalances,
    from: range.from,
    to: range.to,
  }));
  assert.equal(cursor?.from, "2026-12-20");
  assert.equal(cursor?.to, "2026-12-22");
  const page2 = computeRunningBalances(filtered.slice(2), cursor!.balances, () => 0);
  assert.deepEqual(page2.running, [130]);
});

// --- Total terfilter: aggregate server, bukan 50 baris halaman ---
check("summary rentang lampau + gabung filter akun + kosong=0", () => {
  // Aggregate GROUP BY akun untuk rentang 20-22 Des (server):
  // kas masuk 130 keluar 30 (3 mutasi), bank masuk 999 (1 mutasi).
  const agg = [
    { accountId: "kas", totalIn: 130, totalOut: 30, count: 3 },
    { accountId: "bank", totalIn: 999, totalOut: 0, count: 1 },
  ];
  assert.deepEqual(summarizeMovementAggregates(agg, "kas"), {
    totalMasuk: 130, totalKeluar: 30, neto: 100, jumlahMutasi: 3,
  });
  assert.deepEqual(summarizeMovementAggregates(agg, null), {
    totalMasuk: 1129, totalKeluar: 30, neto: 1099, jumlahMutasi: 4,
  });
  // Rentang kosong: tidak ada baris aggregate -> semua 0.
  assert.deepEqual(summarizeMovementAggregates([], "kas"), EMPTY_MOVEMENT_SUMMARY);
  assert.deepEqual(summarizeMovementAggregates(agg, "tidak-ada"), EMPTY_MOVEMENT_SUMMARY);
  // Halaman 2 tidak mengubah total: summary hanya dari aggregate
  // halaman pertama, cursor mengembalikan null (klien mempertahankan).
  const page1Summary = summarizeMovementAggregates(agg, "kas");
  assert.equal(page1Summary.jumlahMutasi, 3); // > 2 baris halaman 1
});

check("saldo akhir rentang per akun", () => {
  assert.equal(endOfRangeBalance(350, 200), 150); // kas akhir 22 Des
  assert.equal(endOfRangeBalance(999, 0), 999);
  assert.equal(endOfRangeBalance(100, -50), 150); // net sesudah negatif
});

console.log(`\n${passed} tes lolos.`);
