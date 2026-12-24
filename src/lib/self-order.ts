// ============================================================
// KASKU Self Order (pickup) — backend publik + kasir.
//
// Pelanggan memesan sendiri lewat halaman publik (tanpa login).
// Alur final: pesanan masuk MENUNGGU_KONFIRMASI -> kasir menerima
// (DITERIMA) atau menolak (DITOLAK, alasan opsional) -> pesanan
// siap (SIAP) -> dibayar & diserahkan / diserahkan (SELESAI).
// QRIS di muka: checkout dilakukan saat kasir menerima (sudah
// lunas). Bayar di kasir: checkout baru saat SIAP, ketika pelanggan
// membayar (Tunai/QRIS di tempat) dan pesanan diserahkan.
// TIDAK ada nomor meja: ini pickup, bukan dine-in. Nama + nomor
// telepon WAJIB supaya kasir bisa memanggil/menghubungi pelanggan
// (notifikasi WhatsApp per tahap dikirim server-side, lihat fonnte.ts).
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
  findHiddenVariantOptions,
  resolveChannelPrice,
  type ChannelSettingsPayload,
  type MenuVariantGroup,
} from "@/lib/channel-settings";
import { getProductImagesBucket } from "@/lib/product-images";

// ─── Status & metode pembayaran ─────────────────────────────
// Kontrak status (web + APK mengikuti persis ini):
//   MENUNGGU_KONFIRMASI -> DITERIMA -> SIAP -> SELESAI
//   MENUNGGU_KONFIRMASI -> DITOLAK
// Baris lama di DB bisa masih berstatus MENUNGGU_VERIFIKASI /
// MENUNGGU_BAYAR_KASIR (= MENUNGGU_KONFIRMASI) atau BATAL
// (= DITOLAK): dibaca terpetakan ke status baru, tulisan baru
// selalu memakai status baru.
export const SELF_ORDER_STATUS = {
  MENUNGGU_KONFIRMASI: "MENUNGGU_KONFIRMASI",
  DITERIMA: "DITERIMA",
  SIAP: "SIAP",
  SELESAI: "SELESAI",
  DITOLAK: "DITOLAK",
} as const;
export type SelfOrderStatus = (typeof SELF_ORDER_STATUS)[keyof typeof SELF_ORDER_STATUS];

/** Petakan status mentah di DB (termasuk status lama) ke status kontrak. */
export function normalizeSelfOrderStatus(raw: string): SelfOrderStatus {
  switch (raw) {
    case SELF_ORDER_STATUS.DITERIMA:
      return SELF_ORDER_STATUS.DITERIMA;
    case SELF_ORDER_STATUS.SIAP:
      return SELF_ORDER_STATUS.SIAP;
    case SELF_ORDER_STATUS.SELESAI:
      return SELF_ORDER_STATUS.SELESAI;
    case SELF_ORDER_STATUS.DITOLAK:
    case "BATAL": // status lama
      return SELF_ORDER_STATUS.DITOLAK;
    case SELF_ORDER_STATUS.MENUNGGU_KONFIRMASI:
    case "MENUNGGU_VERIFIKASI": // status lama (QRIS)
    case "MENUNGGU_BAYAR_KASIR": // status lama (bayar di kasir)
    default:
      return SELF_ORDER_STATUS.MENUNGGU_KONFIRMASI;
  }
}

/** Semua nilai mentah di DB yang berarti status kontrak tertentu. */
export function rawStatusesFor(status: SelfOrderStatus): string[] {
  if (status === SELF_ORDER_STATUS.MENUNGGU_KONFIRMASI) {
    return ["MENUNGGU_KONFIRMASI", "MENUNGGU_VERIFIKASI", "MENUNGGU_BAYAR_KASIR"];
  }
  if (status === SELF_ORDER_STATUS.DITOLAK) return ["DITOLAK", "BATAL"];
  return [status];
}

/** Transisi yang sah; selain ini PATCH dibalas 409. */
export const SELF_ORDER_TRANSITIONS: Record<SelfOrderStatus, SelfOrderStatus[]> = {
  MENUNGGU_KONFIRMASI: [SELF_ORDER_STATUS.DITERIMA, SELF_ORDER_STATUS.DITOLAK],
  DITERIMA: [SELF_ORDER_STATUS.SIAP],
  SIAP: [SELF_ORDER_STATUS.SELESAI],
  SELESAI: [],
  DITOLAK: [],
};

/** Status aktif (belum selesai/ditolak) untuk daftar kasir. */
export const SELF_ORDER_ACTIVE_STATUSES: SelfOrderStatus[] = [
  SELF_ORDER_STATUS.MENUNGGU_KONFIRMASI,
  SELF_ORDER_STATUS.DITERIMA,
  SELF_ORDER_STATUS.SIAP,
];

// ─── Tahap WhatsApp ─────────────────────────────────────────
// Satu tahap WA per transisi kasir; status kirim per tahap
// dicatat di kolom waLog (JSON) dan dikembalikan di GET sebagai
// `wa` (alias `waLog`).
export const SELF_ORDER_WA_STAGES = [
  "terkirim",
  "diterima",
  "ditolak",
  "siap",
  "lunasDiserahkan",
] as const;
export type SelfOrderWaStage = (typeof SELF_ORDER_WA_STAGES)[number];

export interface SelfOrderWaLogEntry {
  status: "MENGIRIM" | "TERKIRIM" | "GAGAL";
  error: string | null;
  /** ISO timestamp percobaan terakhir tahap ini. */
  at: string;
}
export type SelfOrderWaLog = Partial<Record<SelfOrderWaStage, SelfOrderWaLogEntry>>;

/** Tahap WA yang dikirim saat pesanan masuk status tertentu. */
export function waStageForStatus(status: SelfOrderStatus): SelfOrderWaStage | null {
  switch (status) {
    case SELF_ORDER_STATUS.DITERIMA:
      return "diterima";
    case SELF_ORDER_STATUS.DITOLAK:
      return "ditolak";
    case SELF_ORDER_STATUS.SIAP:
      return "siap";
    case SELF_ORDER_STATUS.SELESAI:
      return "lunasDiserahkan";
    default:
      return null;
  }
}

export type SelfOrderPaymentMethod = "QRIS" | "KASIR";

// ─── Batas validasi ─────────────────────────────────────────
export const SELF_ORDER_LIMITS = {
  maxItems: 50,
  maxQtyPerItem: 99,
  maxCustomerNameLength: 60,
  maxNoteLength: 200,
  maxCustomerNoteLength: 300,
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
  /** Catatan global pelanggan untuk resto (opsional, "" bila kosong). */
  customerNote: string;
  items: SelfOrderItemSnapshot[];
  /** JSON mentah itemsJson (sama persis dengan `items` terparse). */
  itemsJson: string;
  total: number;
  paymentMethod: SelfOrderPaymentMethod;
  status: SelfOrderStatus;
  invoiceId: string | null;
  /** Alasan penolakan kasir (opsional, hanya untuk DITOLAK). */
  rejectReason: string | null;
  /** Status kirim WhatsApp per tahap (diterima/ditolak/siap/lunasDiserahkan). */
  wa: SelfOrderWaLog;
  /** Alias `wa` (nama kolom waLog) untuk klien yang membaca nama itu. */
  waLog: SelfOrderWaLog;
  /** Legacy: cermin tahap lunasDiserahkan untuk klien lama. */
  waStatus: string | null;
  waError: string | null;
  /** Token acak link tracking publik /tracking/[token]; null hanya
   *  pada baris lama sebelum backfill ensureSelfOrderTrackingToken. */
  trackingToken: string | null;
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
  customerNote: string | null;
  itemsJson: string;
  total: number;
  paymentMethod: string;
  status: string;
  invoiceId: string | null;
  rejectReason: string | null;
  waLog: string | null;
  waStatus: string | null;
  waError: string | null;
  trackingToken: string | null;
  createdAt: string;
  updatedAt: string;
}

export const SELF_ORDER_COLUMNS =
  '"id", "companyId", "queueNo", "orderDate", "customerName", "customerPhone", "customerNote", ' +
  '"itemsJson", "total", "paymentMethod", "status", "invoiceId", "rejectReason", "waLog", "waStatus", "waError", "trackingToken", "createdAt", "updatedAt"';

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

/** Parse kolom waLog JSON; baris lama tanpa waLog tapi punya waStatus
 *  lama (WA tahap akhir alur lama) ditampilkan sebagai lunasDiserahkan. */
export function parseSelfOrderWaLog(row: {
  waLog?: string | null;
  waStatus?: string | null;
  waError?: string | null;
  updatedAt?: string;
}): SelfOrderWaLog {
  const log: SelfOrderWaLog = {};
  if (row.waLog) {
    try {
      const parsed: unknown = JSON.parse(row.waLog);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const stage of SELF_ORDER_WA_STAGES) {
          const entry = (parsed as Record<string, unknown>)[stage];
          if (!entry || typeof entry !== "object") continue;
          const e = entry as Record<string, unknown>;
          if (e.status !== "MENGIRIM" && e.status !== "TERKIRIM" && e.status !== "GAGAL") continue;
          log[stage] = {
            status: e.status,
            error: typeof e.error === "string" ? e.error : null,
            at: typeof e.at === "string" ? e.at : "",
          };
        }
      }
    } catch {
      // waLog rusak: abaikan, tahap bisa dikirim ulang manual.
    }
  }
  if (
    !log.lunasDiserahkan &&
    (row.waStatus === "TERKIRIM" || row.waStatus === "GAGAL" || row.waStatus === "MENGIRIM")
  ) {
    log.lunasDiserahkan = {
      status: row.waStatus,
      error: row.waError ?? null,
      at: row.updatedAt ?? "",
    };
  }
  return log;
}

export function parseSelfOrderRow(row: SelfOrderRow): SelfOrder {
  const wa = parseSelfOrderWaLog(row);
  return {
    id: row.id,
    companyId: row.companyId,
    queueNo: Number(row.queueNo) || 0,
    orderDate: row.orderDate,
    customerName: row.customerName ?? "",
    customerPhone: row.customerPhone ?? "",
    customerNote: row.customerNote ?? "",
    items: parseItemsJson(row.itemsJson),
    itemsJson: row.itemsJson,
    total: Number(row.total) || 0,
    paymentMethod: row.paymentMethod === "QRIS" ? "QRIS" : "KASIR",
    status: normalizeSelfOrderStatus(row.status),
    invoiceId: row.invoiceId ?? null,
    rejectReason: row.rejectReason ?? null,
    wa,
    waLog: wa,
    waStatus: row.waStatus ?? wa.lunasDiserahkan?.status ?? null,
    waError: row.waError ?? wa.lunasDiserahkan?.error ?? null,
    trackingToken: row.trackingToken ?? null,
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
    "customerNote" TEXT,
    "itemsJson" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "invoiceId" TEXT,
    "rejectReason" TEXT,
    "waLog" TEXT,
    "waStatus" TEXT,
    "waError" TEXT,
    "trackingToken" TEXT,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL
)`;

const SELF_ORDERS_INDEX_SQL = [
  `CREATE INDEX IF NOT EXISTS "self_orders_companyId_status_createdAt_idx" ON "self_orders"("companyId", "status", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "self_orders_companyId_orderDate_queueNo_idx" ON "self_orders"("companyId", "orderDate", "queueNo")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "self_orders_trackingToken_idx" ON "self_orders"("trackingToken")`,
];

// Cache per isolate: DDL cukup sekali selama isolate hidup.
// Bila gagal, cache dibersihkan supaya request berikutnya mencoba lagi.
let ensureTablePromise: Promise<void> | null = null;

export function ensureSelfOrderTable(): Promise<void> {
  if (!ensureTablePromise) {
    ensureTablePromise = (async () => {
      await prisma.$executeRawUnsafe(SELF_ORDERS_CREATE_TABLE_SQL);
      // Kolom tambahan untuk tabel lama yang sudah terbuat sebelum
      // fitur Fonnte / alur final (rejectReason + waLog per tahap)
      // dan sebelum catatan global pelanggan (customerNote).
      const cols = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
        `PRAGMA table_info("self_orders")`
      );
      const names = new Set(cols.map((c: { name: string }) => c.name));
      for (const column of ["waStatus", "waError", "rejectReason", "waLog", "customerNote", "trackingToken"]) {
        if (!names.has(column)) {
          await prisma.$executeRawUnsafe(
            `ALTER TABLE "self_orders" ADD COLUMN "${column}" TEXT`
          );
        }
      }
      for (const sql of SELF_ORDERS_INDEX_SQL) {
        await prisma.$executeRawUnsafe(sql);
      }
    })().catch((err) => {
      // Cooldown 60 dtk: DDL yang gagal tidak diulang tiap request
      // (polling klien lama bisa jadi badai query). Promise gagal
      // tetap ter-cache selama cooldown, lalu dicoba lagi.
      setTimeout(() => { ensureTablePromise = null; }, 60_000);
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
// Cache per isolate TTL 5 menit: fungsi ini dipanggil tiap foto/menu
// publik, padahal company publik praktis tidak berubah. Hasil null
// tidak di-cache supaya company yang baru dibuat langsung terlihat.
let publicCompanyCache: { value: PublicSelfOrderCompany; expiresAt: number } | null = null;

export async function getPublicSelfOrderCompany(): Promise<PublicSelfOrderCompany | null> {
  if (publicCompanyCache && publicCompanyCache.expiresAt > Date.now()) {
    return publicCompanyCache.value;
  }
  const select = { id: true, name: true, address: true, phone: true } as const;
  // Query dipersempit (dulu findMany semua company): contains SQLite
  // memakai LIKE yang case-insensitive untuk ASCII, setara
  // toLowerCase().includes() lama untuk nama ini; take 1 tertua.
  const picked =
    (await prisma.company.findFirst({
      where: { name: { contains: "Ayam Geprek ARY" } },
      select,
      orderBy: { createdAt: "asc" },
    })) ??
    (await prisma.company.findFirst({
      where: { isDemo: false },
      select,
      orderBy: { createdAt: "asc" },
    })) ??
    (await prisma.company.findFirst({ select, orderBy: { createdAt: "asc" } }));
  if (!picked) return null;
  const value = { id: picked.id, name: picked.name, address: picked.address, phone: picked.phone };
  publicCompanyCache = { value, expiresAt: Date.now() + 5 * 60_000 };
  return value;
}

// ─── Lokasi resto (alamat tampil + link Google Maps) ────────
// Owner bisa mengisi alamat tampil + link Google Maps khusus self
// order di Pengaturan; tersimpan server-side per company di tabel
// runtime `self_order_settings` (pola sama dengan self_orders /
// fonnte_settings, tanpa migrasi manual). Bila owner belum mengisi:
// alamat memakai alamat company profile, link maps memakai
// pencarian Google Maps "nama resto + alamat" (atau nama saja bila
// alamat kosong). Endpoint publik hanya mengembalikan hasil
// resolve ini (alamat + link), tidak ada data sensitif.
export interface SelfOrderLocationSettings {
  companyId: string;
  /** Alamat tampil khusus self order; "" = pakai alamat company profile. */
  displayAddress: string;
  /** Link Google Maps dari owner; "" = pencarian otomatis. */
  mapsUrl: string;
}

export interface ResolvedSelfOrderLocation {
  /** Alamat yang ditampilkan ke pelanggan; null bila kosong sama sekali. */
  address: string | null;
  /** Link Google Maps siap dibuka (selalu ada selama nama resto ada). */
  mapsUrl: string;
}

export const SELF_ORDER_LOCATION_LIMITS = {
  maxDisplayAddressLength: 300,
  maxMapsUrlLength: 1000,
} as const;

/** Link pencarian Google Maps untuk query bebas (nama + alamat). */
export function googleMapsSearchUrl(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query.trim())}`;
}

/**
 * Validasi link maps dari owner: kosong = boleh (fallback otomatis),
 * selain itu harus URL http/https yang valid. Mengembalikan link
 * ter-trim; melempar SelfOrderError bila tidak valid.
 */
export function validateSelfOrderMapsUrl(raw: string): string {
  const mapsUrl = raw.trim();
  if (!mapsUrl) return "";
  if (mapsUrl.length > SELF_ORDER_LOCATION_LIMITS.maxMapsUrlLength) {
    throw new SelfOrderError(
      `Link Google Maps maksimal ${SELF_ORDER_LOCATION_LIMITS.maxMapsUrlLength} karakter.`
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(mapsUrl);
  } catch {
    throw new SelfOrderError(
      "Link Google Maps tidak valid. Tempel link dari tombol Bagikan di Google Maps."
    );
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new SelfOrderError(
      "Link Google Maps harus diawali https:// (tempel link dari tombol Bagikan di Google Maps)."
    );
  }
  return mapsUrl;
}

/**
 * Gabungkan isian owner + company profile jadi alamat & link maps
 * final untuk pelanggan. Fungsi murni (bisa diuji tanpa DB).
 */
export function resolveSelfOrderLocation(input: {
  companyName: string;
  companyAddress?: string | null;
  displayAddress?: string | null;
  mapsUrl?: string | null;
}): ResolvedSelfOrderLocation {
  const address =
    input.displayAddress?.trim() || input.companyAddress?.trim() || null;
  const storedMapsUrl = input.mapsUrl?.trim() ?? "";
  // Link tersimpan yang rusak (mis. data lama) jangan diteruskan ke
  // pelanggan: jatuh ke pencarian otomatis.
  let mapsUrl = "";
  if (storedMapsUrl) {
    try {
      mapsUrl = validateSelfOrderMapsUrl(storedMapsUrl);
    } catch {
      mapsUrl = "";
    }
  }
  if (!mapsUrl) {
    const query = [input.companyName.trim(), address ?? ""]
      .filter(Boolean)
      .join(" ");
    mapsUrl = googleMapsSearchUrl(query || "resto");
  }
  return { address, mapsUrl };
}

let ensureLocationPromise: Promise<void> | null = null;
export function ensureSelfOrderLocationTable(): Promise<void> {
  if (!ensureLocationPromise) {
    ensureLocationPromise = (async () => {
      await prisma.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "self_order_settings" (
          "companyId" TEXT NOT NULL PRIMARY KEY,
          "displayAddress" TEXT,
          "mapsUrl" TEXT,
          "updatedAt" TEXT NOT NULL
        )`
      );
    })().catch((err: unknown) => {
      // Cooldown 60 dtk: DDL yang gagal tidak diulang tiap request
      // (polling klien lama bisa jadi badai query). Promise gagal
      // tetap ter-cache selama cooldown, lalu dicoba lagi.
      setTimeout(() => { ensureLocationPromise = null; }, 60_000);
      throw err;
    });
  }
  return ensureLocationPromise;
}

export async function getSelfOrderLocationSettings(
  companyId: string
): Promise<SelfOrderLocationSettings> {
  await ensureSelfOrderLocationTable();
  const rows = await prisma.$queryRawUnsafe<
    Array<{ companyId: string; displayAddress: string | null; mapsUrl: string | null }>
  >(
    `SELECT "companyId", "displayAddress", "mapsUrl"
     FROM "self_order_settings" WHERE "companyId" = ?`,
    companyId
  );
  return {
    companyId,
    displayAddress: rows[0]?.displayAddress ?? "",
    mapsUrl: rows[0]?.mapsUrl ?? "",
  };
}

export async function saveSelfOrderLocationSettings(input: {
  companyId: string;
  displayAddress: string;
  mapsUrl: string;
}): Promise<SelfOrderLocationSettings> {
  const displayAddress = input.displayAddress.trim();
  if (displayAddress.length > SELF_ORDER_LOCATION_LIMITS.maxDisplayAddressLength) {
    throw new SelfOrderError(
      `Alamat tampil maksimal ${SELF_ORDER_LOCATION_LIMITS.maxDisplayAddressLength} karakter.`
    );
  }
  const mapsUrl = validateSelfOrderMapsUrl(input.mapsUrl);
  await ensureSelfOrderLocationTable();
  await prisma.$executeRawUnsafe(
    `INSERT INTO "self_order_settings"
       ("companyId", "displayAddress", "mapsUrl", "updatedAt")
     VALUES (?, ?, ?, ?)
     ON CONFLICT("companyId") DO UPDATE SET
       "displayAddress" = excluded."displayAddress",
       "mapsUrl" = excluded."mapsUrl",
       "updatedAt" = excluded."updatedAt"
     WHERE "self_order_settings"."displayAddress" IS NOT excluded."displayAddress"
        OR "self_order_settings"."mapsUrl" IS NOT excluded."mapsUrl"`,
    input.companyId,
    displayAddress || null,
    mapsUrl || null,
    new Date().toISOString()
  );
  return { companyId: input.companyId, displayAddress, mapsUrl };
}

/**
 * Lokasi final untuk satu company (isian owner + fallback company
 * profile). Kegagalan baca tabel pengaturan tidak menggagalkan
 * pemanggil: cukup fallback dari nama + alamat company profile.
 */
export async function getResolvedSelfOrderLocation(input: {
  companyId: string;
  companyName: string;
  companyAddress?: string | null;
}): Promise<ResolvedSelfOrderLocation> {
  const settings = await getSelfOrderLocationSettings(input.companyId).catch(
    () => null
  );
  return resolveSelfOrderLocation({
    companyName: input.companyName,
    companyAddress: input.companyAddress,
    displayAddress: settings?.displayAddress,
    mapsUrl: settings?.mapsUrl,
  });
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

/**
 * Catatan global pelanggan untuk resto: opsional (undefined/null/""
 * = tanpa catatan), harus string bila dikirim, di-trim, maks
 * SELF_ORDER_LIMITS.maxCustomerNoteLength karakter.
 */
export function validateSelfOrderCustomerNote(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") {
    throw new SelfOrderError("Catatan untuk resto tidak valid.");
  }
  const customerNote = raw.trim();
  if (customerNote.length > SELF_ORDER_LIMITS.maxCustomerNoteLength) {
    throw new SelfOrderError(
      `Catatan untuk resto maksimal ${SELF_ORDER_LIMITS.maxCustomerNoteLength} karakter.`
    );
  }
  return customerNote;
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

    // Self order mengikuti channel Offline: grup/opsi sembunyi di
    // Offline tidak ditawarkan dan tidak mewajibkan pilihan.
    const groups: MenuVariantGroup[] = getProductVariantGroups(product.id, settings, "offline");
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
        const hidden = findHiddenVariantOptions(product.id, settings, [optionId], "offline");
        throw new SelfOrderError(
          hidden.length > 0
            ? `Variasi "${hidden[0].optionName}" pada menu ${product.name} tidak tampil untuk pesanan online. Muat ulang menu.`
            : `Pilihan variasi untuk ${product.name} tidak valid. Muat ulang menu.`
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

// Versi foto produk untuk URL cache (?v=) + ETag: hash pendek dari
// imageKey (key R2 sendiri tidak diekspos ke publik). Foto diganti
// -> imageKey baru (uuid) -> versi berubah -> URL baru, jadi foto
// boleh di-cache browser/CDN immutable jangka panjang tanpa risiko
// foto lama bertahan.
export function productImageVersion(imageKey: string): string {
  let h = 5381;
  for (let i = 0; i < imageKey.length; i++) {
    h = ((h << 5) + h + imageKey.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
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

// ─── Token tracking pelanggan ───────────────────────────────
/** Token acak 192-bit base64url: link /tracking/[token] tidak bisa ditebak. */
export function generateTrackingToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function isValidTrackingToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{20,64}$/.test(token);
}

/** Samarkan nomor telepon untuk halaman publik: 0812••••7890. */
export function maskCustomerPhone(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, "");
  if (digits.length < 8) return "••••";
  return `${digits.slice(0, 4)}••••${digits.slice(-4)}`;
}

/**
 * Pastikan pesanan punya token tracking (backfill aman baris lama:
 * UPDATE bersyarat token kosong, balapan hanya satu yang menang).
 */
export async function ensureSelfOrderTrackingToken(order: SelfOrder): Promise<SelfOrder> {
  if (order.trackingToken) return order;
  await ensureSelfOrderTable();
  const token = generateTrackingToken();
  const affected = await prisma.$executeRawUnsafe(
    `UPDATE "self_orders" SET "trackingToken" = ?
     WHERE "id" = ? AND ("trackingToken" IS NULL OR "trackingToken" = '')`,
    token,
    order.id
  );
  if (affected > 0) return { ...order, trackingToken: token };
  const rows = await prisma.$queryRawUnsafe<SelfOrderRow[]>(
    `SELECT ${SELF_ORDER_COLUMNS} FROM "self_orders" WHERE "id" = ?`,
    order.id
  );
  return rows[0] ? parseSelfOrderRow(rows[0]) : order;
}

/** Pesanan dari token tracking publik, atau null (token salah/format rusak). */
export async function getSelfOrderByTrackingToken(token: string): Promise<SelfOrder | null> {
  if (!isValidTrackingToken(token)) return null;
  await ensureSelfOrderTable();
  const rows = await prisma.$queryRawUnsafe<SelfOrderRow[]>(
    `SELECT ${SELF_ORDER_COLUMNS} FROM "self_orders" WHERE "trackingToken" = ?`,
    token
  );
  return rows[0] ? parseSelfOrderRow(rows[0]) : null;
}

// ─── Buat / daftar / ubah status pesanan ────────────────────
export async function createSelfOrder(input: {
  companyId: string;
  customerName: string;
  customerPhone: string;
  /** Catatan global pelanggan (opsional, sudah tervalidasi). */
  customerNote?: string;
  paymentMethod: SelfOrderPaymentMethod;
  items: SelfOrderItemSnapshot[];
  total: number;
}): Promise<SelfOrder> {
  await ensureSelfOrderTable();
  const now = new Date();
  const id = crypto.randomUUID();
  const orderDate = jakartaDateString(now);
  // Semua metode masuk MENUNGGU_KONFIRMASI; QRIS di muka baru
  // dianggap lunas saat kasir menekan "Sudah Dibayar & Terima".
  const status = SELF_ORDER_STATUS.MENUNGGU_KONFIRMASI;
  const nowIso = now.toISOString();
  const trackingToken = generateTrackingToken();

  // Nomor antrian harian per company dihitung di statement INSERT yang
  // sama (INSERT ... SELECT COALESCE(MAX(queueNo),0)+1) supaya dua
  // pesanan bersamaan tidak membaca MAX yang sama dari aplikasi.
  await prisma.$executeRawUnsafe(
    `INSERT INTO "self_orders" (${SELF_ORDER_COLUMNS})
     SELECT ?, ?, COALESCE(MAX("queueNo"), 0) + 1, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?, ?
     FROM "self_orders"
     WHERE "companyId" = ? AND "orderDate" = ?`,
    id,
    input.companyId,
    orderDate,
    input.customerName,
    input.customerPhone,
    input.customerNote?.trim() || null,
    JSON.stringify(input.items),
    input.total,
    input.paymentMethod,
    status,
    trackingToken,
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
  invalidateSelfOrderReadCache(input.companyId);
  return parseSelfOrderRow(rows[0]);
}

/** Satu pesanan company sesi, atau null. Status sudah terpetakan. */
export async function getSelfOrderById(
  companyId: string,
  id: string
): Promise<SelfOrder | null> {
  await ensureSelfOrderTable();
  const rows = await prisma.$queryRawUnsafe<SelfOrderRow[]>(
    `SELECT ${SELF_ORDER_COLUMNS} FROM "self_orders" WHERE "id" = ? AND "companyId" = ?`,
    id,
    companyId
  );
  return rows[0] ? ensureSelfOrderTrackingToken(parseSelfOrderRow(rows[0])) : null;
}


// Cache mikro per isolate (15 detik) untuk daftar kasir + badge:
// beberapa HP/tab berbagi satu baca D1 per jendela, bukan satu per
// klien. Diinvalidasi saat pesanan dibuat / status berubah di
// isolate yang sama; isolate lain paling telat 15 detik (push FCM
// tetap jalur utama pemberitahuan pesanan baru di APK).
const SELF_ORDER_READ_CACHE_MS = 15_000;
const selfOrderListCache = new Map<string, { at: number; value: SelfOrder[] }>();
const selfOrderBadgeCache = new Map<string, { at: number; value: number }>();
export function invalidateSelfOrderReadCache(companyId: string): void {
  selfOrderListCache.delete(companyId);
  selfOrderBadgeCache.delete(companyId);
}

/**
 * Daftar untuk kasir: pesanan aktif (MENUNGGU_KONFIRMASI termasuk
 * status lama, DITERIMA, SIAP; createdAt asc, yang paling lama di
 * atas) diikuti SELESAI + DITOLAK hari ini (orderDate = hari ini
 * Asia/Jakarta, terbaru dulu, maks 50). Status dikembalikan selalu
 * status kontrak baru + rejectReason + wa per tahap.
 */
export async function listSelfOrdersForCashier(companyId: string): Promise<SelfOrder[]> {
  const cachedList = selfOrderListCache.get(companyId);
  if (cachedList && Date.now() - cachedList.at < SELF_ORDER_READ_CACHE_MS) {
    return cachedList.value;
  }
  await ensureSelfOrderTable();
  const activeRaw = SELF_ORDER_ACTIVE_STATUSES.flatMap(rawStatusesFor);
  const activePlaceholders = activeRaw.map(() => "?").join(", ");
  const active = await prisma.$queryRawUnsafe<SelfOrderRow[]>(
    `SELECT ${SELF_ORDER_COLUMNS} FROM "self_orders"
     WHERE "companyId" = ? AND "status" IN (${activePlaceholders})
     ORDER BY "createdAt" ASC
     LIMIT 200`,
    companyId,
    ...activeRaw
  );
  const finishedRaw = [
    ...rawStatusesFor(SELF_ORDER_STATUS.SELESAI),
    ...rawStatusesFor(SELF_ORDER_STATUS.DITOLAK),
  ];
  const finishedPlaceholders = finishedRaw.map(() => "?").join(", ");
  const finishedToday = await prisma.$queryRawUnsafe<SelfOrderRow[]>(
    `SELECT ${SELF_ORDER_COLUMNS} FROM "self_orders"
     WHERE "companyId" = ? AND "status" IN (${finishedPlaceholders}) AND "orderDate" = ?
     ORDER BY "createdAt" DESC
     LIMIT 50`,
    companyId,
    ...finishedRaw,
    jakartaDateString()
  );
  const orders = [...active, ...finishedToday].map(parseSelfOrderRow);
  // Backfill token pesanan lama supaya link tracking selalu tersedia.
  const withTokens = await Promise.all(orders.map((o) => ensureSelfOrderTrackingToken(o)));
  selfOrderListCache.set(companyId, { at: Date.now(), value: withTokens });
  return withTokens;
}

/**
 * Transisi status kasir dengan validasi server:
 *   MENUNGGU_KONFIRMASI -> DITERIMA | DITOLAK
 *   DITERIMA -> SIAP
 *   SIAP -> SELESAI
 * Selain itu 409. invoiceId dicatat bila dikirim (titik checkout:
 * QRIS di muka saat DITERIMA, bayar di kasir saat SELESAI; tahap
 * akhir QRIS tanpa checkout lagi sehingga invoiceId lama dipertahankan).
 * rejectReason dicatat saat DITOLAK.
 */
export async function updateSelfOrderStatus(input: {
  companyId: string;
  id: string;
  status: SelfOrderStatus;
  invoiceId?: string | null;
  rejectReason?: string | null;
}): Promise<SelfOrder> {
  await ensureSelfOrderTable();
  const current = await getSelfOrderById(input.companyId, input.id);
  if (!current) throw new SelfOrderError("Pesanan tidak ditemukan.", 404);
  if (!SELF_ORDER_TRANSITIONS[current.status].includes(input.status)) {
    throw new SelfOrderError(
      `Pesanan berstatus ${current.status} tidak bisa diubah ke ${input.status}.`,
      409
    );
  }

  const rejectReason =
    input.status === SELF_ORDER_STATUS.DITOLAK
      ? (input.rejectReason?.trim() || null)
      : current.rejectReason;

  // UPDATE bersyarat pada status mentah asal (termasuk status lama
  // yang terpetakan sama): klik ganda / dua kasir bersamaan hanya
  // satu yang menang, yang lain kena 409 di bawah.
  const fromRaw = rawStatusesFor(current.status);
  const fromPlaceholders = fromRaw.map(() => "?").join(", ");
  const affected = await prisma.$executeRawUnsafe(
    `UPDATE "self_orders"
     SET "status" = ?, "invoiceId" = COALESCE(?, "invoiceId"),
         "rejectReason" = ?, "updatedAt" = ?
     WHERE "id" = ? AND "companyId" = ? AND "status" IN (${fromPlaceholders})`,
    input.status,
    input.invoiceId ?? null,
    rejectReason,
    new Date().toISOString(),
    input.id,
    input.companyId,
    ...fromRaw
  );
  if (affected === 0) {
    throw new SelfOrderError("Pesanan sudah diubah kasir lain. Muat ulang daftar.", 409);
  }
  invalidateSelfOrderReadCache(input.companyId);
  const updated = await getSelfOrderById(input.companyId, input.id);
  if (!updated) throw new SelfOrderError("Pesanan tidak ditemukan.", 404);
  return updated;
}

/**
 * Jumlah badge nav: MENUNGGU_KONFIRMASI (termasuk status mentah
 * lama) + SIAP — yang butuh tindakan kasir sekarang. COUNT ringan
 * lewat indeks (companyId, status, createdAt), tanpa membaca
 * baris pesanan/itemsJson seperti listSelfOrdersForCashier.
 */
export async function countSelfOrderBadge(companyId: string): Promise<number> {
  const cachedBadge = selfOrderBadgeCache.get(companyId);
  if (cachedBadge && Date.now() - cachedBadge.at < SELF_ORDER_READ_CACHE_MS) {
    return cachedBadge.value;
  }
  await ensureSelfOrderTable();
  const raw = [
    ...rawStatusesFor(SELF_ORDER_STATUS.MENUNGGU_KONFIRMASI),
    ...rawStatusesFor(SELF_ORDER_STATUS.SIAP),
  ];
  const placeholders = raw.map(() => "?").join(", ");
  const rows = await prisma.$queryRawUnsafe<Array<{ count: number | bigint }>>(
    `SELECT COUNT(*) AS "count" FROM "self_orders"
     WHERE "companyId" = ? AND "status" IN (${placeholders})`,
    companyId,
    ...raw
  );
  const count = Number(rows[0]?.count ?? 0) || 0;
  selfOrderBadgeCache.set(companyId, { at: Date.now(), value: count });
  return count;
}
