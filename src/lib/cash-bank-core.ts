// Logika murni Kas & Bank (tanpa prisma/IO) supaya bisa diuji lokal
// dengan scripts/test-cash-bank.ts dan dipakai bersama API + web.
//
// Konvensi saldo mengikuti normalBalance akun (sama dengan
// getCashBankAccountsWithBalance di accounting.ts):
// - DEBIT (kas/bank aset): masuk = debit, keluar = credit,
//   saldo berjalan = debit - credit kumulatif.
// - CREDIT (kartu kredit/utang): masuk = credit (utang bertambah /
//   belanja pakai kartu), keluar = debit (pelunasan),
//   saldo berjalan = credit - debit kumulatif.

export const SOURCE_LABELS: Record<string, string> = {
  INVOICE: "Penjualan",
  BILL: "Pembelian",
  EXPENSE: "Biaya",
  TRANSFER: "Transfer/Setor",
  PAYMENT: "Pembayaran",
  OPENING_BALANCE: "Saldo Awal",
  MANUAL: "Manual",
  DEPRECIATION: "Penyusutan",
};

export function sourceLabel(sourceType: string): string {
  return SOURCE_LABELS[sourceType] ?? sourceType;
}

/** Net mutasi terhadap saldo akun (positif = saldo bertambah). */
export function netMovement(normalBalance: string, debit: number, credit: number): number {
  return normalBalance === "CREDIT" ? credit - debit : debit - credit;
}

export function amountInOut(
  normalBalance: string,
  debit: number,
  credit: number
): { amountIn: number; amountOut: number } {
  return normalBalance === "CREDIT"
    ? { amountIn: credit, amountOut: debit }
    : { amountIn: debit, amountOut: credit };
}

// ------------------------------------------------------------
// Ringkasan total log terfilter (akun + rentang tanggal).
// Server menghitung SATU aggregate GROUP BY akun atas jurnal
// POSTED dalam rentang; fungsi murni ini menggabungkan baris
// aggregate itu jadi total yang tampil. Klien TIDAK menjumlah
// 50 baris halaman (total harus mencakup semua halaman).
// ------------------------------------------------------------

export interface MovementSummary {
  totalMasuk: number;
  totalKeluar: number;
  neto: number;
  jumlahMutasi: number;
}

export interface AccountMovementAggregate {
  accountId: string;
  totalIn: number;
  totalOut: number;
  count: number;
}

export const EMPTY_MOVEMENT_SUMMARY: MovementSummary = {
  totalMasuk: 0,
  totalKeluar: 0,
  neto: 0,
  jumlahMutasi: 0,
};

/** Gabung aggregate per akun; accountId null = semua akun. */
export function summarizeMovementAggregates(
  aggregates: AccountMovementAggregate[],
  accountId: string | null
): MovementSummary {
  let totalMasuk = 0;
  let totalKeluar = 0;
  let jumlahMutasi = 0;
  for (const agg of aggregates) {
    if (accountId && agg.accountId !== accountId) continue;
    totalMasuk += Number(agg.totalIn) || 0;
    totalKeluar += Number(agg.totalOut) || 0;
    jumlahMutasi += Number(agg.count) || 0;
  }
  return { totalMasuk, totalKeluar, neto: totalMasuk - totalKeluar, jumlahMutasi };
}

/** Saldo akhir rentang = saldo sekarang - net mutasi sesudah rentang. */
export function endOfRangeBalance(currentBalance: number, netAfterRange: number): number {
  return currentBalance - netAfterRange;
}

// ------------------------------------------------------------
// Cursor keyset halaman mutasi (opaque untuk klien).
// { transDate, createdAt, id } = baris terakhir halaman ini dalam
// urutan transDate desc, createdAt desc, journalLine id desc;
// balances = saldo awal halaman BERIKUTNYA per akun yang sudah
// muncul (saldo sesudah mutasi terakhir akun itu di halaman ini,
// dikurangi net mutasi tersebut). Nilai tanggal disimpan apa
// adanya seperti tersimpan di D1 (TEXT ISO) supaya perbandingan
// keyset di SQL konsisten persis dengan ORDER BY.
// ------------------------------------------------------------

export interface MovementCursor {
  transDate: string;
  createdAt: string;
  id: string;
  balances: Record<string, number>;
  // Rentang tanggal halaman ini; cursor rentang lain ditolak server
  // supaya saldo awal tidak tertukar antarfilter.
  from?: string | null;
  to?: string | null;
}

export function encodeCursor(cursor: MovementCursor): string {
  const json = JSON.stringify(cursor);
  // base64url tanpa padding; btoa tersedia di Workers + browser.
  return btoa(unescape(encodeURIComponent(json)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function decodeCursor(raw: string | null | undefined): MovementCursor | null {
  if (!raw) return null;
  try {
    const b64 = raw.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const parsed: unknown = JSON.parse(decodeURIComponent(escape(atob(padded))));
    if (!parsed || typeof parsed !== "object") return null;
    const p = parsed as Record<string, unknown>;
    if (
      typeof p.transDate !== "string" ||
      typeof p.createdAt !== "string" ||
      typeof p.id !== "string"
    ) {
      return null;
    }
    const balances: Record<string, number> = {};
    if (p.balances && typeof p.balances === "object") {
      for (const [k, v] of Object.entries(p.balances as Record<string, unknown>)) {
        if (typeof v === "number" && Number.isFinite(v)) balances[k] = v;
      }
    }
    return {
      transDate: p.transDate,
      createdAt: p.createdAt,
      id: p.id,
      balances,
      from: typeof p.from === "string" ? p.from : null,
      to: typeof p.to === "string" ? p.to : null,
    };
  } catch {
    return null;
  }
}

export interface RunningRow {
  accountId: string;
  normalBalance: string;
  debit: number;
  credit: number;
}

/**
 * Hitung saldo berjalan satu halaman (terbaru dulu).
 * startBalances: saldo yang menjadi runningBalance baris pertama
 * tiap akun di halaman ini (halaman pertama = saldo sekarang;
 * halaman cursor = dari cursor). Akun yang belum ada di
 * startBalances memakai fallbackStart(accountId) — pemanggil
 * menghitungnya (saldo sekarang dikurangi mutasi yang lebih baru
 * dari cursor untuk akun itu).
 * Mengembalikan running per baris + nextStartBalances untuk cursor
 * halaman berikutnya.
 */
export function computeRunningBalances<T extends RunningRow>(
  rows: T[],
  startBalances: Record<string, number>,
  fallbackStart: (accountId: string) => number
): { running: number[]; nextStartBalances: Record<string, number> } {
  const start: Record<string, number> = { ...startBalances };
  const running: number[] = [];
  for (const row of rows) {
    if (!(row.accountId in start)) start[row.accountId] = fallbackStart(row.accountId);
    running.push(start[row.accountId]);
    start[row.accountId] -= netMovement(row.normalBalance, row.debit, row.credit);
  }
  return { running, nextStartBalances: start };
}

// ------------------------------------------------------------
// Setoran kasir ke owner
// ------------------------------------------------------------

export type DepositStatus = "MENUNGGU" | "DITERIMA" | "DITOLAK";

/** Transisi status setor yang sah; selain MENUNGGU tidak bisa diubah. */
export function canConfirmDeposit(status: string): boolean {
  return status === "MENUNGGU";
}

export interface CashAccountLite {
  id: string;
  code: string;
  name: string;
}

/**
 * Akun tujuan setor: akun kas/bank bernama mengandung "Kas Tunai
 * Owner" didahulukan, selain itu yang namanya mengandung "Owner"
 * (case-insensitive). Null bila tidak ada.
 */
export function pickOwnerAccount<T extends CashAccountLite>(accounts: T[]): T | null {
  const exact = accounts.find((a) => a.name.toLowerCase().includes("kas tunai owner"));
  if (exact) return exact;
  return accounts.find((a) => a.name.toLowerCase().includes("owner")) ?? null;
}

/**
 * Akun asal setor dari kandidat berurutan prioritas (shift aktif,
 * shift terakhir, akun kas default): kandidat pertama yang ada di
 * daftar akun kas/bank dan bukan akun tujuan.
 */
export function pickFromAccount<T extends CashAccountLite>(
  accounts: T[],
  candidateIds: Array<string | null | undefined>,
  toAccountId: string
): T | null {
  for (const id of candidateIds) {
    if (!id || id === toAccountId) continue;
    const found = accounts.find((a) => a.id === id);
    if (found) return found;
  }
  // Fallback terakhir: akun kas/bank pertama yang bukan tujuan dan
  // bukan akun owner lain.
  return (
    accounts.find(
      (a) => a.id !== toAccountId && !a.name.toLowerCase().includes("owner")
    ) ?? null
  );
}

export function depositAgeDays(createdAtIso: string, now = new Date()): number {
  const created = new Date(createdAtIso).getTime();
  if (!Number.isFinite(created)) return 0;
  return Math.max(0, Math.floor((now.getTime() - created) / 86_400_000));
}

// ------------------------------------------------------------
// Filter tanggal log mutasi (Asia/Jakarta, UTC+7 tetap, tanpa DST)
// ------------------------------------------------------------

export type CashDatePreset = "all" | "today" | "yesterday" | "last7" | "month" | "custom";

export interface CashDateRange {
  from: string | null; // YYYY-MM-DD inklusif, null = tanpa batas bawah
  to: string | null; // YYYY-MM-DD inklusif, null = tanpa batas atas
}

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Parse YYYY-MM-DD ketat; null bila format/tanggal kalender tidak sah. */
export function parseDateOnly(value: string | null | undefined): { y: number; m: number; d: number } | null {
  if (!value || !DATE_ONLY_RE.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return { y, m, d };
}

export function isValidDateOnly(value: string | null | undefined): boolean {
  return parseDateOnly(value) !== null;
}

function formatDateOnlyUTC(dt: Date): string {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** Tanggal kalender Asia/Jakarta untuk instan `now`, sebagai YYYY-MM-DD. */
export function jakartaToday(now = new Date()): string {
  return formatDateOnlyUTC(new Date(now.getTime() + 7 * 3_600_000));
}

function shiftDateOnly(dateOnly: string, days: number): string {
  const p = parseDateOnly(dateOnly)!;
  return formatDateOnlyUTC(new Date(Date.UTC(p.y, p.m - 1, p.d + days)));
}

/** Rentang preset berdasarkan tanggal Jakarta hari ini. */
export function presetDateRange(preset: Exclude<CashDatePreset, "custom">, now = new Date()): CashDateRange {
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
    default:
      return { from: null, to: null };
  }
}

/**
 * Batas instan rentang tanggal Jakarta dalam format TEXT D1
 * ("+00:00", sama dengan serialisasi Prisma): start = 00:00:00 WIB
 * tanggal `from`, endExclusive = 00:00:00 WIB hari sesudah `to`.
 * Perbandingan leksikografis di SQL = perbandingan instan.
 */
export function jakartaRangeBounds(range: CashDateRange): {
  startText: string | null;
  endExclusiveText: string | null;
} {
  const bound = (dateOnly: string, addDays: number): string => {
    const p = parseDateOnly(dateOnly)!;
    const utc = new Date(Date.UTC(p.y, p.m - 1, p.d + addDays) - 7 * 3_600_000);
    return utc.toISOString().replace("Z", "+00:00");
  };
  return {
    startText: range.from ? bound(range.from, 0) : null,
    endExclusiveText: range.to ? bound(range.to, 1) : null,
  };
}

/** Apakah instan ISO berada di dalam rentang tanggal Jakarta. */
export function isWithinJakartaRange(iso: string, range: CashDateRange): boolean {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return false;
  const { startText, endExclusiveText } = jakartaRangeBounds(range);
  if (startText && t < new Date(startText).getTime()) return false;
  if (endExclusiveText && t >= new Date(endExclusiveText).getTime()) return false;
  return true;
}
