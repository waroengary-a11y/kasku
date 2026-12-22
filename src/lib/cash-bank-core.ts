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
    return { transDate: p.transDate, createdAt: p.createdAt, id: p.id, balances };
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
