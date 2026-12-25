// Uji logika form Terima/Kirim pembayaran: total, pemotongan,
// jurnal seimbang, nomor urut. Jalankan: npx tsx scripts/test-payment-form.ts
import assert from "node:assert";
import {
  computePaymentTotals,
  formatPaymentNo,
  purchasePaymentJournalLines,
  salesPaymentJournalLines,
  validatePaymentInput,
} from "../src/lib/payment-core";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

check("tanpa pemotongan: kas = total dibayar", () => {
  assert.deepEqual(computePaymentTotals(454288, 0, 454288), {
    allocated: 454288,
    deduction: 0,
    cash: 454288,
  });
});

check("pemotongan mengurangi kas, alokasi tetap penuh", () => {
  assert.deepEqual(computePaymentTotals(1000000, 20000, 1500000), {
    allocated: 1000000,
    deduction: 20000,
    cash: 980000,
  });
});

check("alokasi dibatasi sisa tagihan, pemotongan dibatasi alokasi", () => {
  assert.deepEqual(computePaymentTotals(2000000, 500000, 800000), {
    allocated: 800000,
    deduction: 500000,
    cash: 300000,
  });
});

check("validasi pemotongan wajib akun + tidak melebihi total", () => {
  assert.ok(validatePaymentInput({ amount: 100, deduction: 10 }));
  assert.ok(
    validatePaymentInput({ amount: 100, deduction: 200, deductionAccountId: "a" })
  );
  assert.equal(
    validatePaymentInput({ amount: 100, deduction: 10, deductionAccountId: "a" }),
    null
  );
  assert.equal(validatePaymentInput({ amount: 100, deduction: 0 }), null);
});

check("jurnal terima pembayaran seimbang dengan pemotongan", () => {
  const lines = salesPaymentJournalLines({
    cashAccountId: "kas",
    arAccountId: "piutang",
    deductionAccountId: "potongan",
    contactId: "c1",
    invoiceNo: "INV-0001",
    totals: computePaymentTotals(1000000, 20000, 1000000),
  });
  const debit = lines.reduce((s, l) => s + l.debit, 0);
  const credit = lines.reduce((s, l) => s + l.credit, 0);
  assert.equal(debit, 1000000);
  assert.equal(credit, 1000000);
  assert.equal(lines.find((l) => l.accountId === "kas")?.debit, 980000);
  assert.equal(lines.find((l) => l.accountId === "potongan")?.debit, 20000);
});

check("jurnal bayar pembelian seimbang, kas nol bila pemotongan penuh", () => {
  const lines = purchasePaymentJournalLines({
    cashAccountId: "kas",
    apAccountId: "utang",
    deductionAccountId: "utang-pajak",
    contactId: "c1",
    billNo: "BILL-0001",
    totals: computePaymentTotals(500000, 500000, 500000),
  });
  assert.equal(lines.reduce((s, l) => s + l.debit, 0), 500000);
  assert.equal(lines.reduce((s, l) => s + l.credit, 0), 500000);
  assert.equal(lines.some((l) => l.accountId === "kas"), false);
});

check("nomor pembayaran dari urutan PAY", () => {
  assert.equal(formatPaymentNo(null), "PAY-0001");
  assert.equal(
    formatPaymentNo({ prefix: "PAY-", nextNumber: 33, padding: 4 }),
    "PAY-0033"
  );
});

console.log(`\n${passed} tes lolos`);
