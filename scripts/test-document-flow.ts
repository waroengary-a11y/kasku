import assert from "node:assert";
import {
  FLOW_CONFIG,
  clampActionQty,
  computeFlowItems,
  deriveFlowStatus,
  flowActions,
  flowMatchesTab,
  remainingQty,
} from "../src/lib/document-flow-core";

// Tab status persis recon Kledo.
assert.deepEqual(
  FLOW_CONFIG.penawaran.tabs.map((t) => t.label),
  ["Semua", "Open", "Terkirim", "Diterima", "Ditolak", "Kedaluwarsa", "Lainnya"],
);
assert.deepEqual(
  FLOW_CONFIG.pemesanan.tabs.map((t) => t.label),
  ["Semua", "Open", "Terkirim Sebagian", "Selesai", "Ditagih", "Ditagih Sebagian", "Ditutup", "Lainnya"],
);
assert.deepEqual(
  FLOW_CONFIG.pengiriman.tabs.map((t) => t.label),
  ["Semua", "Open", "Selesai", "Terkirim"],
);
assert.deepEqual(
  FLOW_CONFIG["pesanan-pembelian"].tabs.map((t) => t.label),
  ["Semua", "Open", "Diterima Sebagian", "Selesai", "Ditagih", "Ditutup", "Lainnya"],
);
assert.deepEqual(
  FLOW_CONFIG["pengiriman-pembelian"].tabs.map((t) => t.label),
  ["Semua", "Open", "Selesai", "Lainnya"],
);

// Total item: diskon per baris sebelum pajak.
const computed = computeFlowItems([
  { description: "Ayam", qty: 2, unitPrice: 10000, discountPct: 10, taxRate: 11 },
  { description: "Teh", qty: 1, unitPrice: 5000 },
]);
assert.equal(computed.subtotal, 18000 + 5000);
assert.equal(computed.discountTotal, 2000);
assert.equal(computed.taxTotal, 1980);
assert.equal(computed.items[0].lineTotal, 18000 + 1980);

// Status turunan penawaran kedaluwarsa hanya Open/Terkirim.
assert.equal(
  deriveFlowStatus({ kind: "penawaran", status: "SENT", expiryDate: "2026-12-20" }, "2026-12-25"),
  "EXPIRED",
);
assert.equal(
  deriveFlowStatus({ kind: "penawaran", status: "ACCEPTED", expiryDate: "2026-12-20" }, "2026-12-25"),
  "ACCEPTED",
);

// Status turunan pemesanan dari progres qty.
const order = (deliveredQty: number, invoicedQty: number, status = "OPEN") =>
  deriveFlowStatus(
    { kind: "pemesanan", status, items: [{ qty: 10, deliveredQty, invoicedQty }] },
    "2026-12-25",
  );
assert.equal(order(0, 0), "OPEN");
assert.equal(order(4, 0), "PARTIAL_DELIVERED");
assert.equal(order(10, 0), "DONE");
assert.equal(order(10, 3), "PARTIAL_INVOICED");
assert.equal(order(10, 10), "INVOICED");
assert.equal(order(0, 0, "CLOSED"), "CLOSED");
assert.equal(
  deriveFlowStatus(
    { kind: "pesanan-pembelian", status: "OPEN", items: [{ qty: 5, deliveredQty: 2, invoicedQty: 0 }] },
    "2026-12-25",
  ),
  "PARTIAL_RECEIVED",
);

// Tab Lainnya menampung Void, bukan status bernama.
assert.equal(flowMatchesTab("penawaran", "VOID", "OTHER"), true);
assert.equal(flowMatchesTab("penawaran", "OPEN", "OTHER"), false);
assert.equal(flowMatchesTab("pengiriman", "SHIPPED", "SHIPPED"), true);

// Aksi sah per status; Void hanya duplikat.
assert.ok(flowActions("penawaran", "OPEN").includes("konversi-pemesanan"));
assert.ok(flowActions("pemesanan", "PARTIAL_DELIVERED").includes("buat-tagihan"));
assert.deepEqual(flowActions("pengiriman", "VOID"), ["duplikat"]);
assert.ok(!flowActions("pesanan-pembelian", "INVOICED").includes("buat-tagihan"));

// Qty aksi dijepit ke sisa.
assert.equal(remainingQty(10, 4), 6);
assert.equal(clampActionQty(undefined, 6), 6);
assert.equal(clampActionQty(99, 6), 6);
assert.equal(clampActionQty(-2, 6), 0);

console.log("14 tes document-flow lolos");
