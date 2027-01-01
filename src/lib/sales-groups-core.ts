import { jakartaToday, parseDateOnly } from "@/lib/cash-bank-core";

// Logika murni kumpulan Penjualan per channel dalam RENTANG tanggal
// (pola Kledo: satu kotak "DD/MM/YYYY → DD/MM/YYYY", bawaan 1 tahun
// terakhir). Tanpa DB, supaya bisa diuji lokal dan dipakai klien web.
// Server-nya di sales-groups.ts.

export const SALES_GROUP_CHANNELS = [
  { id: "offline", label: "Offline" },
  { id: "gofood", label: "GoFood" },
  { id: "grabfood", label: "GrabFood" },
  { id: "shopeefood", label: "ShopeeFood" },
] as const;

export type SalesGroupChannelId = (typeof SALES_GROUP_CHANNELS)[number]["id"] | "manual";

export interface SalesGroupMethod {
  method: string;
  total: number;
  count: number;
}

export interface SalesGroup {
  channelId: SalesGroupChannelId;
  label: string;
  total: number;
  count: number;
  methods: SalesGroupMethod[];
}

export interface SalesGroupsResult {
  /** Kompatibel lama: sama dengan `from` bila ada. */
  date: string;
  from: string | null;
  to: string | null;
  groups: SalesGroup[];
  grandTotal: number;
  grandCount: number;
}

export interface PosAggRow { channelId: string; total: number; count: number }
export interface PaymentAggRow { channelId: string; method: string; total: number; count: number }
export interface ManualAggRow { total: number; count: number }

// ------------------------------------------------------------
// Rentang tanggal Penjualan (satu filter untuk daftar tagihan,
// grup channel, total, dan ekspor — pola Kledo).
// ------------------------------------------------------------

export interface SalesDateRange {
  from: string | null; // YYYY-MM-DD inklusif, null = tanpa batas bawah
  to: string | null; // YYYY-MM-DD inklusif, null = tanpa batas atas
}

export type SalesDatePreset =
  | "today"
  | "yesterday"
  | "last7"
  | "month"
  | "lastYear"
  | "all"
  | "custom";

export const SALES_DATE_PRESETS: { key: Exclude<SalesDatePreset, "custom">; label: string }[] = [
  { key: "today", label: "Hari Ini" },
  { key: "yesterday", label: "Kemarin" },
  { key: "last7", label: "7 Hari Terakhir" },
  { key: "month", label: "Bulan Ini" },
  { key: "lastYear", label: "1 Tahun Terakhir" },
  { key: "all", label: "Semua Tanggal" },
];

function formatDateOnlyUTC(dt: Date): string {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function shiftDateOnly(dateOnly: string, days: number): string {
  const p = parseDateOnly(dateOnly)!;
  return formatDateOnlyUTC(new Date(Date.UTC(p.y, p.m - 1, p.d + days)));
}

/** Mundur 1 tahun kalender; 29 Feb jatuh ke 28 Feb tahun sebelumnya. */
function minusOneYear(dateOnly: string): string {
  const p = parseDateOnly(dateOnly)!;
  const day = p.m === 2 && p.d === 29 ? 28 : p.d;
  return formatDateOnlyUTC(new Date(Date.UTC(p.y - 1, p.m - 1, day)));
}

/** Bawaan Kledo: hari ini WIB mundur 1 tahun s.d. hari ini WIB. */
export function defaultSalesDateRange(now = new Date()): SalesDateRange {
  const today = jakartaToday(now);
  return { from: minusOneYear(today), to: today };
}

export function salesPresetRange(
  preset: Exclude<SalesDatePreset, "custom">,
  now = new Date(),
): SalesDateRange {
  const today = jakartaToday(now);
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const y = shiftDateOnly(today, -1);
      return { from: y, to: y };
    }
    case "last7":
      return { from: shiftDateOnly(today, -6), to: today };
    case "month":
      return { from: `${today.slice(0, 8)}01`, to: today };
    case "lastYear":
      return defaultSalesDateRange(now);
    case "all":
      return { from: null, to: null };
  }
}

export type NormalizeSalesDateRangeResult =
  | { ok: true; range: SalesDateRange }
  | { ok: false; error: string };

/**
 * Normalisasi parameter rentang dari query string.
 * - `all=1` (tanpa from/to) = Semua Tanggal.
 * - `from`/`to` boleh salah satu saja (batas satunya terbuka).
 * - `date` lama (satu tanggal) tetap diterima = from=to=date.
 * - Tanpa parameter apa pun = bawaan 1 tahun terakhir.
 * Format salah atau from sesudah to = error (400 di route).
 */
export function normalizeSalesDateRange(
  params: {
    from?: string | null;
    to?: string | null;
    date?: string | null;
    all?: string | boolean | null;
  },
  now = new Date(),
): NormalizeSalesDateRangeResult {
  const from = params.from?.trim() || null;
  const to = params.to?.trim() || null;
  const date = params.date?.trim() || null;
  const all = params.all === true || params.all === "1" || params.all === "true";

  if (!from && !to && !date) {
    return { ok: true, range: all ? { from: null, to: null } : defaultSalesDateRange(now) };
  }
  const range: SalesDateRange =
    from || to ? { from, to } : { from: date, to: date };
  for (const value of [range.from, range.to]) {
    if (value && !parseDateOnly(value)) {
      return { ok: false, error: "Format tanggal tidak valid. Gunakan YYYY-MM-DD." };
    }
  }
  if (range.from && range.to && range.from > range.to) {
    return { ok: false, error: "Tanggal dari tidak boleh sesudah tanggal sampai." };
  }
  return { ok: true, range };
}

/** "2026-12-25" → "25/12/2026". */
export function formatDateOnlyDMY(dateOnly: string): string {
  const p = parseDateOnly(dateOnly);
  if (!p) return dateOnly;
  return `${String(p.d).padStart(2, "0")}/${String(p.m).padStart(2, "0")}/${p.y}`;
}

/** Label kotak rentang gaya Kledo: "25/12/2025 → 25/12/2026". */
export function formatSalesRangeLabel(range: SalesDateRange): string {
  if (!range.from && !range.to) return "Semua Tanggal";
  if (range.from && range.to) {
    return `${formatDateOnlyDMY(range.from)} → ${formatDateOnlyDMY(range.to)}`;
  }
  if (range.from) return `${formatDateOnlyDMY(range.from)} → …`;
  return `… → ${formatDateOnlyDMY(range.to!)}`;
}

/** Tanggal kalender Jakarta (YYYY-MM-DD) dari instan ISO. */
export function jakartaDateOnlyOfIso(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return iso.slice(0, 10);
  return formatDateOnlyUTC(new Date(t + 7 * 3_600_000));
}

export function isWithinSalesRange(dateOnly: string, range: SalesDateRange): boolean {
  if (range.from && dateOnly < range.from) return false;
  if (range.to && dateOnly > range.to) return false;
  return true;
}

/** Query string rentang untuk /api/sales/groups. */
export function salesRangeQuery(range: SalesDateRange): string {
  const qs = new URLSearchParams();
  if (range.from) qs.set("from", range.from);
  if (range.to) qs.set("to", range.to);
  if (!range.from && !range.to) qs.set("all", "1");
  return qs.toString();
}

/**
 * Susun grup dari hasil aggregate. Metode pembayaran channel online
 * tidak punya baris Payment (piutang platform), jadi rincian metodenya
 * = nama channel sebesar total grup. Offline dari baris Payment
 * (split Tunai+QRIS terpisah per kaki).
 */
export function buildSalesGroups(
  rangeOrDate: SalesDateRange | string,
  posAgg: PosAggRow[],
  paymentAgg: PaymentAggRow[],
  manualAgg: ManualAggRow,
): SalesGroupsResult {
  const range: SalesDateRange =
    typeof rangeOrDate === "string"
      ? { from: rangeOrDate, to: rangeOrDate }
      : rangeOrDate;
  const groups: SalesGroup[] = SALES_GROUP_CHANNELS.map(({ id, label }) => {
    const agg = posAgg.find((r) => r.channelId === id);
    const total = Number(agg?.total) || 0;
    const count = Number(agg?.count) || 0;
    let methods: SalesGroupMethod[] = paymentAgg
      .filter((r) => r.channelId === id)
      .map((r) => ({ method: r.method, total: Number(r.total) || 0, count: Number(r.count) || 0 }))
      .sort((a, b) => b.total - a.total);
    if (methods.length === 0 && total > 0) {
      methods = [{ method: label, total, count }];
    }
    return { channelId: id, label, total, count, methods };
  });
  groups.push({
    channelId: "manual",
    label: "Tagihan Manual",
    total: Number(manualAgg?.total) || 0,
    count: Number(manualAgg?.count) || 0,
    methods: [],
  });
  return {
    date: range.from ?? range.to ?? jakartaToday(),
    from: range.from,
    to: range.to,
    groups,
    grandTotal: groups.reduce((s, g) => s + g.total, 0),
    grandCount: groups.reduce((s, g) => s + g.count, 0),
  };
}

export function normalizeSalesGroupDate(value: string | null | undefined): string {
  return value && parseDateOnly(value) ? value : jakartaToday();
}
