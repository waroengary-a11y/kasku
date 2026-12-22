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
  encodeCursor,
  netMovement,
  pickFromAccount,
  pickOwnerAccount,
  sourceLabel,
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

console.log(`\n${passed} tes lolos.`);
