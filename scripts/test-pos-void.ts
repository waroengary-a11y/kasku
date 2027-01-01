// Uji logika batal transaksi POS.
// Jalankan: npx tsx scripts/test-pos-void.ts
import assert from "node:assert";
import {
  assertCanVoidPosTransaction,
  assertVoidReason,
  isBalanced,
  PosVoidError,
  reverseJournalLines,
  voidEligibility,
} from "../src/lib/pos-void-core";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

const kasir = { userId: "kasir-1", isOwner: false, hasPosPermission: true };
const owner = { userId: "owner-1", isOwner: true, hasPosPermission: false };
const ownTx = {
  cashierId: "kasir-1",
  shiftId: "shift-1",
  channelId: "offline",
  clientMutationId: null,
};

check("kasir transaksi sendiri shift aktif boleh", () => {
  assertCanVoidPosTransaction({ actor: kasir, transaction: ownTx, activeShiftId: "shift-1" });
});

check("owner semua transaksi boleh", () => {
  assertCanVoidPosTransaction({
    actor: owner,
    transaction: { ...ownTx, cashierId: "kasir-2", shiftId: "shift-lama" },
    activeShiftId: null,
  });
});

check("alasan kosong ditolak", () => {
  assert.throws(() => assertVoidReason("  "), PosVoidError);
  assert.equal(assertVoidReason("  salah   input "), "salah input");
});

check("transaksi orang lain ditolak", () => {
  assert.throws(
    () =>
      assertCanVoidPosTransaction({
        actor: kasir,
        transaction: { ...ownTx, cashierId: "kasir-2" },
        activeShiftId: "shift-1",
      }),
    /hanya bisa membatalkan transaksi sendiri/,
  );
});

check("shift tutup/beda ditolak untuk kasir", () => {
  assert.throws(
    () => assertCanVoidPosTransaction({ actor: kasir, transaction: ownTx, activeShiftId: null }),
    /shift aktif/,
  );
  assert.throws(
    () => assertCanVoidPosTransaction({ actor: kasir, transaction: ownTx, activeShiftId: "shift-2" }),
    /shift aktif/,
  );
});

check("self order selesai hanya owner", () => {
  const tx = { ...ownTx, clientMutationId: "self-order-abc" };
  assert.throws(
    () =>
      assertCanVoidPosTransaction({
        actor: kasir,
        transaction: tx,
        activeShiftId: "shift-1",
        selfOrderStatus: "SELESAI",
      }),
    /hanya bisa dilakukan Owner/,
  );
  assertCanVoidPosTransaction({
    actor: kasir,
    transaction: tx,
    activeShiftId: "shift-1",
    selfOrderStatus: "DITERIMA",
  });
});

check("jurnal pembalik seimbang kas+QRIS kembali", () => {
  const reversed = reverseJournalLines(
    [
      { accountId: "kas", debit: 10000, credit: 0, description: "Tunai" },
      { accountId: "qris", debit: 7000, credit: 0, description: "QRIS" },
      { accountId: "penjualan", debit: 0, credit: 17000, description: "Penjualan" },
    ],
    "KSR-0001",
  );
  assert.equal(isBalanced(reversed), true);
  assert.deepEqual(
    reversed.map((l) => [l.accountId, l.debit, l.credit]),
    [
      ["kas", 0, 10000],
      ["qris", 0, 7000],
      ["penjualan", 17000, 0],
    ],
  );
});

check("eligibilitas riwayat: kasir sendiri shift aktif tampil, lain beralasan", () => {
  // Screenshot 1 Jan 2027: kasir Aropi, transaksi sendiri, shift aktif.
  assert.deepEqual(
    voidEligibility({ actor: kasir, transaction: ownTx, activeShiftId: "shift-1" }),
    { canVoid: true, reason: null },
  );
  const other = voidEligibility({
    actor: kasir,
    transaction: { ...ownTx, cashierId: "kasir-lain" },
    activeShiftId: "shift-1",
  });
  assert.equal(other.canVoid, false);
  assert.match(other.reason ?? "", /transaksi sendiri/);
  const closed = voidEligibility({ actor: kasir, transaction: ownTx, activeShiftId: null });
  assert.equal(closed.canVoid, false);
  assert.match(closed.reason ?? "", /shift aktifnya/);
  assert.equal(
    voidEligibility({
      actor: { userId: "owner-1", isOwner: true, hasPosPermission: false },
      transaction: { ...ownTx, cashierId: "kasir-lain", shiftId: null },
      activeShiftId: null,
    }).canVoid,
    true,
  );
});

console.log(`\n${passed} tes lolos.`);
