import { jakartaToday, parseDateOnly } from "@/lib/cash-bank-core";

// Tanggal transaksi Kasir POS pilihan Owner (25 Des 2026): owner bisa
// input susulan dengan tanggal lampau di Pages/Worker/APK. Kasir tidak
// bisa — server menolak tanggal kiriman non-owner, bukan hanya UI
// disembunyikan. Tanggal masa depan ditolak. Jam transaksi memakai jam
// sekarang (WIB) pada tanggal terpilih, jadi tanggal kalender Jakarta
// tidak bergeser; tanggal hari ini = instan sekarang apa adanya.

export type PosTransactionDateResult =
  | { ok: true; date: Date; dateOnly: string; isBackdated: boolean }
  | { ok: false; status: number; error: string };

export function resolvePosTransactionDate(input: {
  transDate?: unknown;
  isOwner: boolean;
  now?: Date;
}): PosTransactionDateResult {
  const now = input.now ?? new Date();
  const today = jakartaToday(now);
  const raw = typeof input.transDate === "string" ? input.transDate.trim() : "";
  if (!raw) {
    return { ok: true, date: now, dateOnly: today, isBackdated: false };
  }
  if (!input.isOwner) {
    return {
      ok: false,
      status: 403,
      error: "Tanggal transaksi hanya bisa dipilih oleh Owner. Kasir mencatat transaksi tanggal hari ini.",
    };
  }
  const parsed = parseDateOnly(raw);
  if (!parsed) {
    return {
      ok: false,
      status: 400,
      error: "Tanggal transaksi tidak valid. Gunakan format YYYY-MM-DD.",
    };
  }
  if (raw > today) {
    return {
      ok: false,
      status: 400,
      error: "Tanggal transaksi tidak boleh di masa depan. Pilih hari ini atau tanggal lampau.",
    };
  }
  if (raw === today) {
    return { ok: true, date: now, dateOnly: today, isBackdated: false };
  }
  // Jam dinding WIB sekarang ditempel ke tanggal terpilih:
  // instan UTC = tanggal terpilih + jam WIB - 7 jam.
  const wibNow = new Date(now.getTime() + 7 * 3_600_000);
  const date = new Date(
    Date.UTC(
      parsed.y,
      parsed.m - 1,
      parsed.d,
      wibNow.getUTCHours(),
      wibNow.getUTCMinutes(),
      wibNow.getUTCSeconds(),
      wibNow.getUTCMilliseconds(),
    ) - 7 * 3_600_000,
  );
  return { ok: true, date, dateOnly: raw, isBackdated: true };
}
