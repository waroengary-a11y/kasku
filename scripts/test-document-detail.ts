import assert from "node:assert";
import {
  formatDDMMYYYY,
  formatPantauTime,
  itemDiscountPct,
  kirimTagihanWaUrl,
  pantauHeadline,
  paymentSummaryLines,
} from "../src/lib/document-detail-core";

// Tanggal referensi 24/12/2026 & 25/12/2026.
assert.equal(formatDDMMYYYY("2026-12-24T00:00:00.000Z"), "24/12/2026");
assert.equal(formatDDMMYYYY("2026-12-25T00:00:00.000Z"), "25/12/2026");
assert.equal(formatDDMMYYYY(null), "—");

// Pantau: 02:24 UTC = 09:24 WIB, pola "25 Des 2026 09:24".
assert.equal(formatPantauTime("2026-12-25T02:24:00.000Z"), "25 Des 2026 09:24");
assert.equal(
  pantauHeadline({
    lastChangedBy: "RENDY",
    lastChangedAt: "2026-12-25T02:24:00.000Z",
    fromAudit: true,
    entries: [],
  }),
  "Terakhir diubah oleh RENDY pada 25 Des 2026 09:24",
);
assert.equal(
  pantauHeadline({
    lastChangedBy: "RENDY",
    lastChangedAt: "2026-12-25T02:24:00.000Z",
    fromAudit: false,
    entries: [],
  }),
  "Dibuat oleh RENDY pada 25 Des 2026 09:24",
);

// Diskon turunan: tanpa diskon 0%, diskon 20% terbaca 20%.
assert.equal(itemDiscountPct(1, 56000, 0, 56000), 0);
assert.equal(itemDiscountPct(2, 100000, 0, 160000), 20);
assert.equal(itemDiscountPct(1, 100000, 11, 88800), 20);
assert.equal(itemDiscountPct(1, 0, 0, 0), 0);

// Baris pembayaran referensi: KAS 205.000 lalu BCA 56.000.
const lines = paymentSummaryLines(
  [
    { allocatedAmount: 205000, payment: { paymentNo: "IP/02152", cashAccountId: "kas", method: "Tunai" } },
    { allocatedAmount: 56000, payment: { paymentNo: "IP/02151", cashAccountId: "bca", method: "QRIS" } },
    { allocatedAmount: 1000, payment: { paymentNo: "IP/02153", cashAccountId: "hilang", method: "Tunai" } },
  ],
  new Map([
    ["kas", "KAS"],
    ["bca", "BCA"],
  ]),
);
assert.deepEqual(
  lines.map((l) => [l.label, l.amount]),
  [
    ["Pembayaran KAS", 205000],
    ["Pembayaran BCA", 56000],
    ["Pembayaran Tunai", 1000],
  ],
);

// Kirim Tagihan: nomor 08 -> 62, teks memuat nomor + sisa.
const url = kirimTagihanWaUrl({
  phone: "0811-1301-991",
  docNo: "INV/06010",
  contactName: "OFFLINE",
  grandTotal: 261000,
  balanceDue: 0,
  dueDate: "2026-12-25T00:00:00.000Z",
  pageUrl: "https://ayamary.pages.dev/penjualan/abc/",
});
assert.ok(url.startsWith("https://wa.me/628111301991?text="));
const text = decodeURIComponent(url.split("?text=")[1]);
assert.ok(text.includes("INV/06010"));
assert.ok(text.includes("25/12/2026"));

console.log("test-document-detail: semua lolos");
