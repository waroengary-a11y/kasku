// Uji logika edit pembayaran transaksi POS.
// Jalankan: npx tsx scripts/test-pos-payment-edit.ts
import assert from "node:assert";
import {
  assertCanEditPosPayment,
  assertPaymentEditReason,
  paymentEditEligibility,
  paymentEditJournalLines,
  samePaymentLegs,
  validatePaymentLegs,
} from "../src/lib/pos-payment-edit-core";
import { isBalanced, PosVoidError } from "../src/lib/pos-void-core";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

const kasir = { userId: "kasir-1", isOwner: false, hasPosPermission: true };
const owner = { userId: "owner-1", isOwner: true, hasPosPermission: false };
const ownTx = { cashierId: "kasir-1", shiftId: "shift-1", channelId: "offline", clientMutationId: null };

check("kasir transaksi sendiri shift aktif boleh", () => {
  assertCanEditPosPayment({ actor: kasir, transaction: ownTx, activeShiftId: "shift-1" });
});

check("owner semua transaksi offline boleh", () => {
  assertCanEditPosPayment({
    actor: owner,
    transaction: { ...ownTx, cashierId: "kasir-2", shiftId: "shift-lama" },
    activeShiftId: null,
  });
});

check("channel online ditolak kasir dan owner dengan penjelasan platform", () => {
  for (const actor of [kasir, owner]) {
    assert.throws(
      () => assertCanEditPosPayment({ actor, transaction: { ...ownTx, channelId: "gofood" }, activeShiftId: "shift-1" }),
      /piutang platform/,
    );
  }
  const e = paymentEditEligibility({ actor: kasir, transaction: { ...ownTx, channelId: "shopeefood" }, activeShiftId: "shift-1" });
  assert.equal(e.canEditPayment, false);
  assert.match(e.editPaymentReason ?? "", /piutang platform/);
});

check("transaksi orang lain dan shift beda ditolak untuk kasir", () => {
  assert.throws(
    () => assertCanEditPosPayment({ actor: kasir, transaction: { ...ownTx, cashierId: "kasir-2" }, activeShiftId: "shift-1" }),
    /transaksi sendiri/,
  );
  assert.throws(
    () => assertCanEditPosPayment({ actor: kasir, transaction: ownTx, activeShiftId: null }),
    /shift aktif/,
  );
});

check("alasan wajib", () => {
  assert.throws(() => assertPaymentEditReason(""), PosVoidError);
  assert.equal(assertPaymentEditReason("  salah  pencet QRIS "), "salah pencet QRIS");
});

check("kaki gabungan total sama persis lolos", () => {
  const legs = validatePaymentLegs(
    [
      { method: "Tunai", amount: 10000, cashAccountId: "kas" },
      { method: "QRIS", amount: 7000, cashAccountId: "qris" },
    ],
    17000,
  );
  assert.equal(legs.length, 2);
});

check("total tidak sama, metode dobel, metode asing, akun kosong ditolak", () => {
  assert.throws(
    () => validatePaymentLegs([{ method: "Tunai", amount: 16000, cashAccountId: "kas" }], 17000),
    /harus sama persis/,
  );
  assert.throws(
    () =>
      validatePaymentLegs(
        [
          { method: "Tunai", amount: 10000, cashAccountId: "kas" },
          { method: "Tunai", amount: 7000, cashAccountId: "kas" },
        ],
        17000,
      ),
    /dipakai dua kali/,
  );
  assert.throws(
    () => validatePaymentLegs([{ method: "Kartu Debit", amount: 17000, cashAccountId: "bank" }], 17000),
    /Tunai, QRIS, atau Transfer Bank/,
  );
  assert.throws(
    () => validatePaymentLegs([{ method: "QRIS", amount: 17000, cashAccountId: "" }], 17000),
    /wajib dipilih/,
  );
});

check("jurnal reklasifikasi seimbang, lama dikredit baru didebit", () => {
  const lines = paymentEditJournalLines({
    transactionNo: "KSR-0205",
    oldLegs: [{ method: "Tunai", amount: 26000, cashAccountId: "kas" }],
    newLegs: [
      { method: "QRIS", amount: 20000, cashAccountId: "qris" },
      { method: "Transfer Bank", amount: 6000, cashAccountId: "bank" },
    ],
    contactId: "kontak-1",
  });
  assert.equal(isBalanced(lines), true);
  assert.equal(lines.find((l) => l.accountId === "kas")?.credit, 26000);
  assert.equal(lines.find((l) => l.accountId === "qris")?.debit, 20000);
  assert.equal(lines.reduce((s, l) => s + l.debit, 0), 26000);
});

check("kaki sama persis terdeteksi tidak ada perubahan", () => {
  const a = [{ method: "Tunai", amount: 17000, cashAccountId: "kas" }];
  assert.equal(samePaymentLegs(a, [...a]), true);
  assert.equal(samePaymentLegs(a, [{ method: "QRIS", amount: 17000, cashAccountId: "qris" }]), false);
});

console.log(`\n${passed} tes lolos`);
