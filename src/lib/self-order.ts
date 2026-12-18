// ============================================================
// KASKU Self Order (pickup) — backend publik + kasir.
//
// Pelanggan memesan sendiri lewat halaman publik (tanpa login),
// membayar via QRIS (transfer ke QR statis toko, diverifikasi
// kasir) atau bayar di kasir saat pickup. TIDAK ada nomor meja:
// ini pickup, bukan dine-in. Nama + nomor telepon WAJIB supaya
// kasir bisa memanggil/menghubungi pelanggan.
//
// Tabel `self_orders` sengaja BUKAN model Prisma: dibuat runtime
// lewat ensureSelfOrderTable() (CREATE TABLE IF NOT EXISTS) supaya
// fitur jalan di D1 live tanpa menunggu migrasi manual. File
// prisma/migrations/202612190001_add_self_orders/migration.sql
// hanya catatan skema yang sama — jangan dijalankan terpisah
// tanpa menyelaraskan isi CREATE TABLE di bawah.
//
// Harga SELALU dihitung ulang di server dari sellPrice produk +
// resolveChannelPrice(..., "offline", settings) + extra variasi.
// Harga dari klien tidak pernah dipercaya/dibaca.
// ============================================================

import { prisma } from "@/lib/prisma";
import {
  getProductVariantGroups,
  resolveChannelPrice,
  type ChannelSettingsPayload,
  type MenuVariantGroup,
} from "@/lib/channel-settings";
import { getProductImagesBucket } from "@/lib/product-images";

// ─── Status & metode pembayaran ─────────────────────────────
export const SELF_ORDER_STATUS = {
  MENUNGGU_VERIFIKASI: "MENUNGGU_VERIFIKASI", // QRIS: menunggu kasir cek bukti/uang masuk
  MENUNGGU_BAYAR_KASIR: "MENUNGGU_BAYAR_KASIR", // KASIR: bayar saat pickup
  SELESAI: "SELESAI",
  BATAL: "BATAL",
} as const;
export type SelfOrderStatus = (typeof SELF_ORDER_STATUS)[keyof typeof SELF_ORDER_STATUS];

/** Dua status awal yang masih menunggu tindakan kasir. */
export const SELF_ORDER_WAITING_STATUSES: SelfOrderStatus[] = [
  SELF_ORDER_STATUS.MENUNGGU_VERIFIKASI,
  SELF_ORDER_STATUS.MENUNGGU_BAYAR_KASIR,
];

export type SelfOrderPaymentMethod = "QRIS" | "KASIR";

// ─── Batas validasi ─────────────────────────────────────────
export const SELF_ORDER_LIMITS = {
  maxItems: 50,
  maxQtyPerItem: 99,
  maxCustomerNameLength: 60,
  maxNoteLength: 200,
  maxVariantOptionsPerItem: 50,
} as const;

/** Error validasi/keadaan dengan status HTTP yang siap dibalas route. */
export class SelfOrderError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "SelfOrderError";
    this.status = status;
  }
}

// ─── Tipe pesanan ───────────────────────────────────────────
/** Snapshot satu item seperti tersimpan di itemsJson. */
export interface SelfOrderItemSnapshot {
  productId: string;
  name: string;
  qty: number;
  /** Harga pasang satuan (price dari resolveChannelPrice offline). */
  unitPrice: number;
  /** Diskon otomatis satuan (autoDiscountRp); dibayar = unitPrice - discountRp. */
  discountRp: number;
  /** Nama opsi variasi terpilih, digabung ", " ("" bila tidak ada). */
  variantsLabel: string;
  /** Total extra harga variasi per satuan. */
  variantsExtraPrice: number;
  note: string;
}

export interface SelfOrder {
  id: string;
  companyId: string;
  queueNo: number;
  /** Tanggal antrian "YYYY-MM-DD" zona Asia/Jakarta. */
  orderDate: string;
  customerName: string;
  customerPhone: string;
  items: SelfOrderItemSnapshot[];
  /** JSON mentah itemsJson (sama persis dengan `items` terparse). */
  itemsJson: string;
  total: number;
  paymentMethod: SelfOrderPaymentMethod;
  status: SelfOrderStatus;
  invoiceId: string | null;
  /** Status kirim WhatsApp Fonnte: null=belum, "TERKIRIM", "GAGAL". */
  waStatus: string | null;
  waError: string | null;
  createdAt: string;
  updatedAt: string;
}

interface SelfOrderRow {
  id: string;
  companyId: string;
  queueNo: number;
  orderDate: string;
  customerName: string | null;
  customerPhone: string | null;
  itemsJson: string;
  total: number;
  paymentMethod: string;
  status: string;
  invoiceId: string | null;
  waStatus: string | null;
  waError: string | null;
  createdAt: string;
  updatedAt: string;
}

const SELF_ORDER_COLUMNS =
  '"id", "companyId", "queueNo", "orderDate", "customerName", "customerPhone", ' +
  '"itemsJson", "total", "paymentMethod", "status", "invoiceId", "waStatus", "waError", "createdAt", "updatedAt"';

function parseItemsJson(itemsJson: string): SelfOrderItemSnapshot[] {
  try {
    const parsed: unknown = JSON.parse(itemsJson);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((it): it is Record<string, unknown> => Boolean(it) && typeof it === "object")
      .map((it) => ({
        productId: String(it.productId ?? ""),
        name: String(it.name ?? ""),
        qty: Number(it.qty) || 0,
        unitPrice: Number(it.unitPrice) || 0,
        discountRp: Number(it.discountRp) || 0,
        variantsLabel: String(it.variantsLabel ?? ""),
        variantsExtraPrice: Number(it.variantsExtraPrice) || 0,
        note: String(it.note ?? ""),
      }));
  } catch {
    return [];
  }
}

export function parseSelfOrderRow(row: SelfOrderRow): SelfOrder {
  return {
    id: row.id,
    companyId: row.companyId,
    queueNo: Number(row.queueNo) || 0,
    orderDate: row.orderDate,
    customerName: row.customerName ?? "",
    customerPhone: row.customerPhone ?? "",
    items: parseItemsJson(row.itemsJson),
    itemsJson: row.itemsJson,
    total: Number(row.total) || 0,
    paymentMethod: row.paymentMethod === "QRIS" ? "QRIS" : "KASIR",
    status: (Object.values(SELF_ORDER_STATUS) as string[]).includes(row.status)
      ? (row.status as SelfOrderStatus)
      : SELF_ORDER_STATUS.MENUNGGU_BAYAR_KASIR,
    invoiceId: row.invoiceId ?? null,
    waStatus: row.waStatus ?? null,
    waError: row.waError ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// ─── Tabel runtime ──────────────────────────────────────────
// Isi CREATE TABLE ini harus sama dengan migration.sql catatan.
export const SELF_ORDERS_CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS "self_orders" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "companyId" TEXT NOT NULL,
    "queueNo" INTEGER NOT NULL,
    "orderDate" TEXT NOT NULL,
    "customerName" TEXT,
    "customerPhone" TEXT,
    "itemsJson" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "invoiceId" TEXT,
    "waStatus" TEXT,
    "waError" TEXT,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL
)`;

const SELF_ORDERS_INDEX_SQL = [
  `CREATE INDEX IF NOT EXISTS "self_orders_companyId_status_createdAt_idx" ON "self_orders"("companyId", "status", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "self_orders_companyId_orderDate_queueNo_idx" ON "self_orders"("companyId", "orderDate", "queueNo")`,
];

// Cache per isolate: DDL cukup sekali selama isolate hidup.
// Bila gagal, cache dibersihkan supaya request berikutnya mencoba lagi.
let ensureTablePromise: Promise<void> | null = null;

export function ensureSelfOrderTable(): Promise<void> {
  if (!ensureTablePromise) {
    ensureTablePromise = (async () => {
      await prisma.$executeRawUnsafe(SELF_ORDERS_CREATE_TABLE_SQL);
      // Kolom WA untuk tabel lama yang sudah terbuat sebelum fitur Fonnte.
      const cols = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
        `PRAGMA table_info("self_orders")`
      );
      const names = new Set(cols.map((c: { name: string }) => c.name));
      if (!names.has("waStatus")) {
        await prisma.$executeRawUnsafe(`ALTER TABLE "self_orders" ADD COLUMN "waStatus" TEXT`);
      }
      if (!names.has("waError")) {
        await prisma.$executeRawUnsafe(`ALTER TABLE "self_orders" ADD COLUMN "waError" TEXT`);
      }
      for (const sql of SELF_ORDERS_INDEX_SQL) {
        await prisma.$executeRawUnsafe(sql);
      }
    })().catch((err) => {
      ensureTablePromise = null;
      throw err;
    });
  }
  return ensureTablePromise;
}

// ─── Tenant publik ──────────────────────────────────────────
export interface PublicSelfOrderCompany {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
}

/**
 * Company yang dilayani halaman self order publik:
 * 1. company bernama mengandung "Ayam Geprek ARY" (case-insensitive,
 *    yang tertua bila lebih dari satu),
 * 2. fallback company non-demo tertua,
 * 3. fallback company tertua apa pun.
 * Null bila belum ada company sama sekali.
 */
export async function getPublicSelfOrderCompany(): Promise<PublicSelfOrderCompany | null> {
  const companies = await prisma.company.findMany({
    select: { id: true, name: true, address: true, phone: true, isDemo: true },
    orderBy: { createdAt: "asc" },
  });
  if (companies.length === 0) return null;
  type CompanyRow = PublicSelfOrderCompany & { isDemo: boolean };
  const picked =
    companies.find((c: CompanyRow) => c.name.toLowerCase().includes("ayam geprek ary")) ??
    companies.find((c: CompanyRow) => !c.isDemo) ??
    companies[0];
  return { id: picked.id, name: picked.name, address: picked.address, phone: picked.phone };
}

// ─── Tanggal Asia/Jakarta ───────────────────────────────────
/** "YYYY-MM-DD" menurut zona Asia/Jakarta untuk tanggal antrian harian. */
export function jakartaDateString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// ─── Validasi pelanggan (nama + telepon wajib) ──────────────
/**
 * Nomor telepon Indonesia yang wajar: boleh diawali +62 / 62 / 08,
 * spasi dan strip diabaikan, total digit (tanpa "+") 9–15, dan
 * setelah normalisasi diawali "08" atau "628".
 */
export function isValidIndonesianPhone(raw: string): boolean {
  const compact = raw.trim().replace(/[\s-]/g, "");
  if (!/^\+?\d+$/.test(compact)) return false;
  if (compact.startsWith("+") && !compact.startsWith("+62")) return false;
  const digits = compact.replace(/^\+/, "");
  if (digits.length < 9 || digits.length > 15) return false;
  return digits.startsWith("08") || digits.startsWith("628");
}

export interface SelfOrderCustomerInput {
  customerName?: unknown;
  customerPhone?: unknown;
}

export function validateSelfOrderCustomer(input: SelfOrderCustomerInput): {
  customerName: string;
  customerPhone: string;
} {
  const customerName = typeof input.customerName === "string" ? input.customerName.trim() : "";
  if (!customerName) throw new SelfOrderError("Nama pelanggan wajib diisi.");
  if (customerName.length > SELF_ORDER_LIMITS.maxCustomerNameLength) {
    throw new SelfOrderError(
      `Nama pelanggan maksimal ${SELF_ORDER_LIMITS.maxCustomerNameLength} karakter.`
    );
  }
  // Disimpan apa adanya (hanya di-trim), bukan dinormalisasi.
  const customerPhone = typeof input.customerPhone === "string" ? input.customerPhone.trim() : "";
  if (!customerPhone) throw new SelfOrderError("Nomor telepon wajib diisi.");
  if (!isValidIndonesianPhone(customerPhone)) {
    throw new SelfOrderError(
      "Nomor telepon tidak valid. Gunakan nomor Indonesia, contoh 081234567890 atau +6281234567890."
    );
  }
  return { customerName, customerPhone };
}

// ─── Hitung harga server (fungsi murni, bisa diuji) ─────────
export interface SelfOrderItemInput {
  productId?: unknown;
  qty?: unknown;
  variantOptionIds?: unknown;
  note?: unknown;
}

export interface SelfOrderPricedProduct {
  id: string;
  name: string;
  sellPrice: number;
}

function rupiah(value: number): number {
  return Math.round(Number(value) || 0);
}

/**
 * Validasi item + hitung snapshot & total dari data server.
 * `products` adalah produk tenant yang isSold=true (sudah disaring
 * pemanggil); productId di luar daftar itu ditolak.
 * Total = Σ (payPrice + variantsExtraPrice) × qty, dengan
 * payPrice = unitPrice - discountRp dari resolveChannelPrice offline.
 */
export function priceSelfOrderItems(
  products: SelfOrderPricedProduct[],
  settings: ChannelSettingsPayload,
  rawItems: unknown
): { items: SelfOrderItemSnapshot[]; total: number } {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new SelfOrderError("Pesanan harus berisi minimal 1 item.");
  }
  if (rawItems.length > SELF_ORDER_LIMITS.maxItems) {
    throw new SelfOrderError(`Pesanan maksimal ${SELF_ORDER_LIMITS.maxItems} item.`);
  }
  const productById = new Map(products.map((p) => [p.id, p]));

  const items: SelfOrderItemSnapshot[] = [];
  let total = 0;

  for (const raw of rawItems as SelfOrderItemInput[]) {
    if (!raw || typeof raw !== "object") throw new SelfOrderError("Item pesanan tidak valid.");
    const productId = typeof raw.productId === "string" ? raw.productId : "";
    const product = productById.get(productId);
    if (!product) {
      throw new SelfOrderError("Ada produk yang tidak ditemukan atau tidak dijual. Muat ulang menu.");
    }

    const qty = raw.qty;
    if (
      typeof qty !== "number" ||
      !Number.isInteger(qty) ||
      qty < 1 ||
      qty > SELF_ORDER_LIMITS.maxQtyPerItem
    ) {
      throw new SelfOrderError(
        `Jumlah untuk ${product.name} harus bilangan bulat 1–${SELF_ORDER_LIMITS.maxQtyPerItem}.`
      );
    }

    const note = raw.note === undefined || raw.note === null ? "" : raw.note;
    if (typeof note !== "string") throw new SelfOrderError("Catatan item tidak valid.");
    const trimmedNote = note.trim();
    if (trimmedNote.length > SELF_ORDER_LIMITS.maxNoteLength) {
      throw new SelfOrderError(
        `Catatan untuk ${product.name} maksimal ${SELF_ORDER_LIMITS.maxNoteLength} karakter.`
      );
    }

    // Variasi: hanya opsi dari grup yang benar-benar tersambung ke produk ini.
    let selectedIds: string[] = [];
    if (raw.variantOptionIds !== undefined && raw.variantOptionIds !== null) {
      if (
        !Array.isArray(raw.variantOptionIds) ||
        raw.variantOptionIds.some((v) => typeof v !== "string")
      ) {
        throw new SelfOrderError(`Pilihan variasi untuk ${product.name} tidak valid.`);
      }
      selectedIds = [...new Set(raw.variantOptionIds as string[])];
      if (selectedIds.length > SELF_ORDER_LIMITS.maxVariantOptionsPerItem) {
        throw new SelfOrderError(`Pilihan variasi untuk ${product.name} terlalu banyak.`);
      }
    }

    const groups: MenuVariantGroup[] = getProductVariantGroups(product.id, settings);
    const optionOwner = new Map<string, { group: MenuVariantGroup; name: string; extraPrice: number }>();
    for (const group of groups) {
      for (const option of group.options) {
        optionOwner.set(option.id, {
          group,
          name: option.name,
          extraPrice: Math.max(0, rupiah(option.extraPrice)),
        });
      }
    }

    const selectedPerGroup = new Map<string, number>();
    const variantNames: string[] = [];
    let variantsExtraPrice = 0;
    for (const optionId of selectedIds) {
      const owner = optionOwner.get(optionId);
      if (!owner) {
        throw new SelfOrderError(
          `Pilihan variasi untuk ${product.name} tidak valid. Muat ulang menu.`
        );
      }
      selectedPerGroup.set(owner.group.id, (selectedPerGroup.get(owner.group.id) ?? 0) + 1);
      variantNames.push(owner.name);
      variantsExtraPrice += owner.extraPrice;
    }
    for (const group of groups) {
      const count = selectedPerGroup.get(group.id) ?? 0;
      if (group.required && count === 0) {
        throw new SelfOrderError(`Pilihan "${group.name}" untuk ${product.name} wajib dipilih.`);
      }
      if (group.selectionType === "single" && count > 1) {
        throw new SelfOrderError(
          `Pilihan "${group.name}" untuk ${product.name} hanya boleh dipilih satu.`
        );
      }
    }

    const resolved = resolveChannelPrice(rupiah(product.sellPrice), product.id, "offline", settings);
    const unitPrice = rupiah(resolved.price);
    const payPrice = Math.max(0, rupiah(resolved.payPrice));
    const discountRp = Math.max(0, unitPrice - payPrice);

    items.push({
      productId: product.id,
      name: product.name,
      qty,
      unitPrice,
      discountRp,
      variantsLabel: variantNames.join(", "),
      variantsExtraPrice,
      note: trimmedNote,
    });
    total += (payPrice + variantsExtraPrice) * qty;
  }

  return { items, total };
}

// ─── QRIS statis di R2 ──────────────────────────────────────
export function selfOrderQrisKey(companyId: string): string {
  return `${companyId}/self-order/qris`;
}

/** True bila gambar QRIS tenant sudah diunggah owner. Bucket belum tersambung = false. */
export async function isSelfOrderQrisAvailable(companyId: string): Promise<boolean> {
  const bucket = await getProductImagesBucket();
  if (!bucket) return false;
  try {
    const object = await bucket.get(selfOrderQrisKey(companyId));
    if (!object) return false;
    // Body tidak dipakai di sini; batalkan stream supaya koneksi R2 bebas.
    await object.body?.cancel().catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

// ─── Buat / daftar / ubah status pesanan ────────────────────
export async function createSelfOrder(input: {
  companyId: string;
  customerName: string;
  customerPhone: string;
  paymentMethod: SelfOrderPaymentMethod;
  items: SelfOrderItemSnapshot[];
  total: number;
}): Promise<SelfOrder> {
  await ensureSelfOrderTable();
  const now = new Date();
  const id = crypto.randomUUID();
  const orderDate = jakartaDateString(now);
  const status =
    input.paymentMethod === "QRIS"
      ? SELF_ORDER_STATUS.MENUNGGU_VERIFIKASI
      : SELF_ORDER_STATUS.MENUNGGU_BAYAR_KASIR;
  const nowIso = now.toISOString();

  // Nomor antrian harian per company dihitung di statement INSERT yang
  // sama (INSERT ... SELECT COALESCE(MAX(queueNo),0)+1) supaya dua
  // pesanan bersamaan tidak membaca MAX yang sama dari aplikasi.
  await prisma.$executeRawUnsafe(
    `INSERT INTO "self_orders" (${SELF_ORDER_COLUMNS})
     SELECT ?, ?, COALESCE(MAX("queueNo"), 0) + 1, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?
     FROM "self_orders"
     WHERE "companyId" = ? AND "orderDate" = ?`,
    id,
    input.companyId,
    orderDate,
    input.customerName,
    input.customerPhone,
    JSON.stringify(input.items),
    input.total,
    input.paymentMethod,
    status,
    nowIso,
    nowIso,
    input.companyId,
    orderDate
  );

  const rows = await prisma.$queryRawUnsafe<SelfOrderRow[]>(
    `SELECT ${SELF_ORDER_COLUMNS} FROM "self_orders" WHERE "id" = ?`,
    id
  );
  if (!rows[0]) throw new SelfOrderError("Pesanan gagal tersimpan. Coba lagi.", 500);
  return parseSelfOrderRow(rows[0]);
}

/**
 * Daftar untuk kasir: semua pesanan menunggu (createdAt asc, yang
 * paling lama menunggu di atas) diikuti pesanan SELESAI hari ini
 * (orderDate = hari ini Asia/Jakarta, terbaru dulu, maks 50).
 */
export async function listSelfOrdersForCashier(companyId: string): Promise<SelfOrder[]> {
  await ensureSelfOrderTable();
  const waiting = await prisma.$queryRawUnsafe<SelfOrderRow[]>(
    `SELECT ${SELF_ORDER_COLUMNS} FROM "self_orders"
     WHERE "companyId" = ? AND "status" IN (?, ?)
     ORDER BY "createdAt" ASC
     LIMIT 200`,
    companyId,
    SELF_ORDER_WAITING_STATUSES[0],
    SELF_ORDER_WAITING_STATUSES[1]
  );
  const finishedToday = await prisma.$queryRawUnsafe<SelfOrderRow[]>(
    `SELECT ${SELF_ORDER_COLUMNS} FROM "self_orders"
     WHERE "companyId" = ? AND "status" = ? AND "orderDate" = ?
     ORDER BY "createdAt" DESC
     LIMIT 50`,
    companyId,
    SELF_ORDER_STATUS.SELESAI,
    jakartaDateString()
  );
  return [...waiting, ...finishedToday].map(parseSelfOrderRow);
}

export async function updateSelfOrderStatus(input: {
  companyId: string;
  id: string;
  action: "SELESAI" | "BATALKAN";
  invoiceId?: string | null;
}): Promise<SelfOrder> {
  await ensureSelfOrderTable();
  const nextStatus =
    input.action === "SELESAI" ? SELF_ORDER_STATUS.SELESAI : SELF_ORDER_STATUS.BATAL;
  const invoiceId = input.action === "SELESAI" ? (input.invoiceId ?? null) : null;

  // Hanya dari status menunggu, hanya company sesi: satu UPDATE
  // bersyarat, jadi klik ganda / dua kasir tidak saling menimpa.
  const affected = await prisma.$executeRawUnsafe(
    `UPDATE "self_orders"
     SET "status" = ?, "invoiceId" = COALESCE(?, "invoiceId"), "updatedAt" = ?
     WHERE "id" = ? AND "companyId" = ? AND "status" IN (?, ?)`,
    nextStatus,
    invoiceId,
    new Date().toISOString(),
    input.id,
    input.companyId,
    SELF_ORDER_WAITING_STATUSES[0],
    SELF_ORDER_WAITING_STATUSES[1]
  );

  const rows = await prisma.$queryRawUnsafe<SelfOrderRow[]>(
    `SELECT ${SELF_ORDER_COLUMNS} FROM "self_orders" WHERE "id" = ? AND "companyId" = ?`,
    input.id,
    input.companyId
  );
  if (!rows[0]) throw new SelfOrderError("Pesanan tidak ditemukan.", 404);
  if (affected === 0) {
    throw new SelfOrderError("Pesanan sudah selesai atau dibatalkan sebelumnya.", 409);
  }
  return parseSelfOrderRow(rows[0]);
}
