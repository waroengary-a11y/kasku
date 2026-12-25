// Dokumen alur Penjualan/Pembelian pola Kledo: Penawaran, Pemesanan,
// Pengiriman (Penjualan) + Pesanan Pembelian, Pengiriman Pembelian
// (penerimaan). Modul murni (tanpa prisma) supaya bisa diuji dan
// dipakai komponen client + server. Jurnal/stok TIDAK dibuat di
// dokumen alur — hanya saat konversi jadi Tagihan (jalur existing).

export type FlowKind =
  | "penawaran"
  | "pemesanan"
  | "pengiriman"
  | "pesanan-pembelian"
  | "pengiriman-pembelian";

export const FLOW_KINDS: FlowKind[] = [
  "penawaran",
  "pemesanan",
  "pengiriman",
  "pesanan-pembelian",
  "pengiriman-pembelian",
];

export function isFlowKind(v: string): v is FlowKind {
  return (FLOW_KINDS as string[]).includes(v);
}

export interface FlowKindConfig {
  kind: FlowKind;
  title: string; // judul daftar, mis. "Penawaran"
  docLabel: string; // label dokumen, mis. "Penawaran"
  module: "penjualan" | "pembelian";
  moduleLabel: string;
  basePath: string; // /penjualan/penawaran
  contactLabel: string; // Pelanggan / Vendor
  contactType: "customer" | "vendor";
  seqType: string; // docType NumberSequence
  defaultPrefix: string;
  priceLabel: string; // Harga / Harga Beli
  tabs: Array<{ key: string; label: string }>;
  // kolom tanggal kedua di daftar
  secondDate: { key: "expiryDate" | "deliveryDate" | "dueDate"; label: string } | null;
  panduan: string[];
}

const TAB = (key: string, label: string) => ({ key, label });

export const FLOW_CONFIG: Record<FlowKind, FlowKindConfig> = {
  penawaran: {
    kind: "penawaran",
    title: "Penawaran",
    docLabel: "Penawaran",
    module: "penjualan",
    moduleLabel: "Penjualan",
    basePath: "/penjualan/penawaran",
    contactLabel: "Pelanggan",
    contactType: "customer",
    seqType: "QUO",
    defaultPrefix: "QUO-",
    priceLabel: "Harga",
    tabs: [
      TAB("ALL", "Semua"), TAB("OPEN", "Open"), TAB("SENT", "Terkirim"),
      TAB("ACCEPTED", "Diterima"), TAB("REJECTED", "Ditolak"),
      TAB("EXPIRED", "Kedaluwarsa"), TAB("OTHER", "Lainnya"),
    ],
    secondDate: { key: "expiryDate", label: "Berlaku Sampai" },
    panduan: [
      "Tambah penawaran untuk pelanggan, isi item, harga, dan masa berlaku.",
      "Tandai Terkirim saat penawaran sudah dikirim ke pelanggan.",
      "Bila diterima, konversi menjadi Pemesanan atau langsung Tagihan — jurnal dan stok baru tercatat di Tagihan.",
      "Penawaran yang lewat masa berlaku otomatis tampil Kedaluwarsa.",
    ],
  },
  pemesanan: {
    kind: "pemesanan",
    title: "Pemesanan",
    docLabel: "Pemesanan",
    module: "penjualan",
    moduleLabel: "Penjualan",
    basePath: "/penjualan/pemesanan",
    contactLabel: "Pelanggan",
    contactType: "customer",
    seqType: "SO",
    defaultPrefix: "SO-",
    priceLabel: "Harga",
    tabs: [
      TAB("ALL", "Semua"), TAB("OPEN", "Open"),
      TAB("PARTIAL_DELIVERED", "Terkirim Sebagian"), TAB("DONE", "Selesai"),
      TAB("INVOICED", "Ditagih"), TAB("PARTIAL_INVOICED", "Ditagih Sebagian"),
      TAB("CLOSED", "Ditutup"), TAB("OTHER", "Lainnya"),
    ],
    secondDate: { key: "deliveryDate", label: "Tgl. Pengiriman" },
    panduan: [
      "Catat pesanan pelanggan beserta uang muka (DP) bila ada.",
      "Buat Pengiriman dari detail pemesanan, boleh sebagian per item.",
      "Buat Tagihan dari detail pemesanan, boleh sebagian; DP mengurangi sisa tagihan saat penagihan terakhir.",
      "Tutup pemesanan bila tidak dilanjutkan lagi.",
    ],
  },
  pengiriman: {
    kind: "pengiriman",
    title: "Pengiriman",
    docLabel: "Pengiriman",
    module: "penjualan",
    moduleLabel: "Penjualan",
    basePath: "/penjualan/pengiriman",
    contactLabel: "Pelanggan",
    contactType: "customer",
    seqType: "DO",
    defaultPrefix: "DO-",
    priceLabel: "Harga",
    tabs: [
      TAB("ALL", "Semua"), TAB("OPEN", "Open"),
      TAB("DONE", "Selesai"), TAB("SHIPPED", "Terkirim"),
    ],
    secondDate: { key: "deliveryDate", label: "Tgl. Pengiriman" },
    panduan: [
      "Pengiriman bisa dibuat langsung atau dari Pemesanan pelanggan.",
      "Tandai Terkirim saat barang berangkat, Selesai saat sudah diterima pelanggan.",
      "Buat Tagihan dari pengiriman untuk mencatat penjualan, jurnal, dan stok keluar.",
    ],
  },
  "pesanan-pembelian": {
    kind: "pesanan-pembelian",
    title: "Pesanan Pembelian",
    docLabel: "Pesanan Pembelian",
    module: "pembelian",
    moduleLabel: "Pembelian",
    basePath: "/pembelian/pesanan",
    contactLabel: "Vendor",
    contactType: "vendor",
    seqType: "PO",
    defaultPrefix: "PO-",
    priceLabel: "Harga Beli",
    tabs: [
      TAB("ALL", "Semua"), TAB("OPEN", "Open"),
      TAB("PARTIAL_RECEIVED", "Diterima Sebagian"), TAB("DONE", "Selesai"),
      TAB("INVOICED", "Ditagih"), TAB("CLOSED", "Ditutup"), TAB("OTHER", "Lainnya"),
    ],
    secondDate: { key: "deliveryDate", label: "Tgl. Pengiriman" },
    panduan: [
      "Catat pesanan ke vendor sebelum barang datang.",
      "Buat Pengiriman Pembelian (penerimaan) dari detail pesanan, boleh sebagian per item.",
      "Buat Tagihan Pembelian dari detail pesanan untuk mencatat utang, jurnal, dan stok masuk.",
      "Tutup pesanan bila tidak dilanjutkan lagi.",
    ],
  },
  "pengiriman-pembelian": {
    kind: "pengiriman-pembelian",
    title: "Pengiriman Pembelian",
    docLabel: "Pengiriman Pembelian",
    module: "pembelian",
    moduleLabel: "Pembelian",
    basePath: "/pembelian/pengiriman",
    contactLabel: "Vendor",
    contactType: "vendor",
    seqType: "GRN",
    defaultPrefix: "GRN-",
    priceLabel: "Harga Beli",
    tabs: [
      TAB("ALL", "Semua"), TAB("OPEN", "Open"),
      TAB("DONE", "Selesai"), TAB("OTHER", "Lainnya"),
    ],
    secondDate: { key: "deliveryDate", label: "Tgl. Penerimaan" },
    panduan: [
      "Catat penerimaan barang dari vendor, langsung atau dari Pesanan Pembelian.",
      "Tandai Selesai bila barang sudah diperiksa dan diterima.",
      "Buat Tagihan Pembelian dari penerimaan untuk mencatat utang, jurnal, dan stok masuk.",
    ],
  },
};

export interface FlowItemInput {
  productId?: string | null;
  description: string;
  qty: number;
  unit?: string;
  unitPrice: number;
  discountPct?: number;
  taxRate?: number;
  tag?: string | null;
}

export interface FlowItem extends Required<Omit<FlowItemInput, "productId" | "tag">> {
  id?: string;
  productId: string | null;
  tag: string | null;
  lineTotal: number;
  deliveredQty: number;
  invoicedQty: number;
}

export function computeFlowItems(items: FlowItemInput[]): {
  items: FlowItem[];
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
} {
  let subtotal = 0;
  let discountTotal = 0;
  let taxTotal = 0;
  const out = items.map((it) => {
    const qty = Number(it.qty) || 0;
    const unitPrice = Number(it.unitPrice) || 0;
    const discountPct = Number(it.discountPct) || 0;
    const taxRate = Number(it.taxRate) || 0;
    const gross = qty * unitPrice;
    const discount = gross * (discountPct / 100);
    const net = gross - discount;
    const tax = net * (taxRate / 100);
    subtotal += net;
    discountTotal += discount;
    taxTotal += tax;
    return {
      productId: it.productId || null,
      description: it.description,
      qty,
      unit: it.unit || "pcs",
      unitPrice,
      discountPct,
      taxRate,
      tag: it.tag?.trim() || null,
      lineTotal: net + tax,
      deliveredQty: 0,
      invoicedQty: 0,
    };
  });
  return { items: out, subtotal, discountTotal, taxTotal };
}

export interface FlowDocLike {
  kind: FlowKind;
  status: string;
  expiryDate?: string | null;
  items?: Array<{ qty: number; deliveredQty?: number; invoicedQty?: number }>;
}

// Status tampil diturunkan dari status tersimpan + progres item,
// supaya tab recon (Terkirim Sebagian/Ditagih Sebagian/dll) selalu
// cocok dengan qty nyata, bukan status yang bisa basi.
export function deriveFlowStatus(doc: FlowDocLike, today: string): string {
  const { kind, status } = doc;
  if (status === "VOID" || status === "CLOSED") return status;
  if (kind === "penawaran") {
    if (
      (status === "OPEN" || status === "SENT") &&
      doc.expiryDate &&
      doc.expiryDate.slice(0, 10) < today
    ) {
      return "EXPIRED";
    }
    return status;
  }
  if (kind === "pemesanan" || kind === "pesanan-pembelian") {
    const items = doc.items ?? [];
    if (items.length === 0) return status;
    const totalQty = items.reduce((s, i) => s + (Number(i.qty) || 0), 0);
    const delivered = items.reduce((s, i) => s + (Number(i.deliveredQty) || 0), 0);
    const invoiced = items.reduce((s, i) => s + (Number(i.invoicedQty) || 0), 0);
    if (totalQty > 0 && invoiced >= totalQty) return "INVOICED";
    if (invoiced > 0) return "PARTIAL_INVOICED";
    if (totalQty > 0 && delivered >= totalQty) return "DONE";
    if (delivered > 0) {
      return kind === "pemesanan" ? "PARTIAL_DELIVERED" : "PARTIAL_RECEIVED";
    }
    return "OPEN";
  }
  return status;
}

export const FLOW_STATUS_LABEL: Record<string, string> = {
  OPEN: "Open",
  SENT: "Terkirim",
  ACCEPTED: "Diterima",
  REJECTED: "Ditolak",
  EXPIRED: "Kedaluwarsa",
  PARTIAL_DELIVERED: "Terkirim Sebagian",
  PARTIAL_RECEIVED: "Diterima Sebagian",
  DONE: "Selesai",
  SHIPPED: "Terkirim",
  INVOICED: "Ditagih",
  PARTIAL_INVOICED: "Ditagih Sebagian",
  CLOSED: "Ditutup",
  VOID: "Void",
  DRAFT: "Draf",
};

export function flowStatusLabel(status: string): string {
  return FLOW_STATUS_LABEL[status] ?? status;
}

// Tab "Lainnya" menampung status di luar tab bernama (Void/Draf/dll),
// pola daftar Tagihan existing.
export function flowMatchesTab(kind: FlowKind, displayStatus: string, tabKey: string): boolean {
  if (tabKey === "ALL") return true;
  if (tabKey !== "OTHER") return displayStatus === tabKey;
  const named = new Set(
    FLOW_CONFIG[kind].tabs.map((t) => t.key).filter((k) => k !== "ALL" && k !== "OTHER"),
  );
  return !named.has(displayStatus);
}

// Aksi yang sah per jenis+status tampil. Server menegakkan daftar
// yang sama; UI hanya menampilkan tombol dari sini.
export type FlowAction =
  | "tandai-terkirim"
  | "diterima"
  | "ditolak"
  | "selesai"
  | "tutup"
  | "void"
  | "duplikat"
  | "konversi-pemesanan"
  | "buat-pengiriman"
  | "buat-tagihan";

export function flowActions(kind: FlowKind, displayStatus: string): FlowAction[] {
  if (displayStatus === "VOID") return ["duplikat"];
  const base: FlowAction[] = ["duplikat", "void"];
  switch (kind) {
    case "penawaran":
      if (displayStatus === "OPEN") return ["tandai-terkirim", "diterima", "ditolak", "konversi-pemesanan", "buat-tagihan", ...base];
      if (displayStatus === "SENT" || displayStatus === "EXPIRED") return ["diterima", "ditolak", "konversi-pemesanan", "buat-tagihan", ...base];
      if (displayStatus === "ACCEPTED") return ["konversi-pemesanan", "buat-tagihan", ...base];
      return base;
    case "pemesanan":
      if (displayStatus === "CLOSED" || displayStatus === "INVOICED") return base;
      return ["buat-pengiriman", "buat-tagihan", "tutup", ...base];
    case "pengiriman":
      if (displayStatus === "OPEN") return ["tandai-terkirim", "selesai", "buat-tagihan", ...base];
      if (displayStatus === "SHIPPED") return ["selesai", "buat-tagihan", ...base];
      if (displayStatus === "DONE") return ["buat-tagihan", ...base];
      return base;
    case "pesanan-pembelian":
      if (displayStatus === "CLOSED" || displayStatus === "INVOICED") return base;
      return ["buat-pengiriman", "buat-tagihan", "tutup", ...base];
    case "pengiriman-pembelian":
      if (displayStatus === "OPEN") return ["selesai", "buat-tagihan", ...base];
      if (displayStatus === "DONE") return ["buat-tagihan", ...base];
      return base;
  }
}

export const FLOW_ACTION_LABEL: Record<FlowAction, string> = {
  "tandai-terkirim": "Tandai Terkirim",
  diterima: "Tandai Diterima",
  ditolak: "Tandai Ditolak",
  selesai: "Tandai Selesai",
  tutup: "Tutup Dokumen",
  void: "Void",
  duplikat: "Duplikat",
  "konversi-pemesanan": "Konversi ke Pemesanan",
  "buat-pengiriman": "Buat Pengiriman",
  "buat-tagihan": "Buat Tagihan",
};

// Sisa qty yang masih bisa dikirim/ditagih per item; input qty aksi
// dijepit ke sisa ini di server (tidak bisa melebihi pesanan).
export function remainingQty(qty: number, doneQty: number): number {
  return Math.max(0, (Number(qty) || 0) - (Number(doneQty) || 0));
}

export function clampActionQty(requested: number | undefined, remaining: number): number {
  if (requested === undefined || requested === null || Number.isNaN(Number(requested))) {
    return remaining;
  }
  return Math.min(Math.max(0, Number(requested)), remaining);
}

// Bentuk dokumen yang dikirim server ke client (daftar/detail).
export interface FlowDoc {
  id: string;
  kind: FlowKind;
  docNo: string;
  contactId: string;
  contactName: string | null;
  transDate: string;
  dueDate: string | null;
  deliveryDate: string | null;
  expiryDate: string | null;
  status: string;
  displayStatus: string;
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  grandTotal: number;
  paidAmount: number;
  dpApplied: number;
  reference: string | null;
  tag: string | null;
  email: string | null;
  warehouseId: string | null;
  warehouseName: string | null;
  salespersonId: string | null;
  salespersonName: string | null;
  shippingAddress: string | null;
  shippingCourier: string | null;
  shippingFee: number;
  notes: string | null;
  terms: string | null;
  sourceKind: string | null;
  sourceId: string | null;
  sourceDocNo: string | null;
  convertedDocId: string | null;
  convertedDocNo: string | null;
  attachmentName: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
  totalQty: number;
}

export interface FlowDocDetail extends FlowDoc {
  items: FlowItem[];
  contact: { id: string; name: string; email: string | null; phone: string | null; address: string | null };
  audit: Array<{ id: string; action: string; summary: string | null; createdAt: string; userName: string | null }>;
}

