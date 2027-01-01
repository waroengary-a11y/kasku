// Aturan murni batal transaksi POS (tanpa DB) — dipakai server dan tes.

export interface PosVoidActor {
  userId: string;
  isOwner: boolean;
  hasPosPermission: boolean;
}

export interface PosVoidTransaction {
  cashierId: string | null;
  shiftId: string | null;
  channelId: string;
  clientMutationId: string | null;
}

export function normalizeVoidReason(reason: unknown): string {
  return typeof reason === "string" ? reason.trim().replace(/\s+/g, " ") : "";
}

export function assertVoidReason(reason: unknown): string {
  const normalized = normalizeVoidReason(reason);
  if (normalized.length < 3) {
    throw new PosVoidError("Alasan pembatalan wajib diisi.", 400);
  }
  if (normalized.length > 300) {
    throw new PosVoidError("Alasan pembatalan maksimal 300 karakter.", 400);
  }
  return normalized;
}

export class PosVoidError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function isSelfOrderTransaction(tx: PosVoidTransaction): boolean {
  return Boolean(tx.clientMutationId?.startsWith("self-order-"));
}

/**
 * Kasir hanya transaksi sendiri pada shift OPEN miliknya yang sedang
 * aktif. Owner semua transaksi. Self order yang sudah diserahkan
 * (SELESAI) hanya owner, karena pelanggan sudah menerima pesanan.
 */
export function assertCanVoidPosTransaction(input: {
  actor: PosVoidActor;
  transaction: PosVoidTransaction;
  activeShiftId: string | null;
  selfOrderStatus?: string | null;
}): void {
  const { actor, transaction, activeShiftId, selfOrderStatus } = input;
  if (actor.isOwner) return;
  if (!actor.hasPosPermission) {
    throw new PosVoidError("Tidak memiliki akses Kasir POS.", 403);
  }
  if (transaction.cashierId !== actor.userId) {
    throw new PosVoidError("Kasir hanya bisa membatalkan transaksi sendiri.", 403);
  }
  if (!activeShiftId || transaction.shiftId !== activeShiftId) {
    throw new PosVoidError(
      "Transaksi hanya bisa dibatalkan kasir pada shift aktifnya. Minta Owner bila shift sudah tutup.",
      403,
    );
  }
  if (isSelfOrderTransaction(transaction) && selfOrderStatus === "SELESAI") {
    throw new PosVoidError(
      "Self order sudah diserahkan ke pelanggan. Pembatalan hanya bisa dilakukan Owner.",
      403,
    );
  }
}

/** Keputusan tampil tombol Batalkan Transaksi + alasan bila tidak boleh.
 * Server yang memutuskan (state shift di client bisa basi), client
 * hanya merender: tombol bila canVoid, alasan singkat bila tidak. */
export function voidEligibility(input: {
  actor: PosVoidActor;
  transaction: PosVoidTransaction;
  activeShiftId: string | null;
  selfOrderStatus?: string | null;
}): { canVoid: boolean; reason: string | null } {
  try {
    assertCanVoidPosTransaction(input);
    return { canVoid: true, reason: null };
  } catch (err) {
    return {
      canVoid: false,
      reason: err instanceof Error ? err.message : "Tidak bisa dibatalkan.",
    };
  }
}

export interface JournalLineLike {
  accountId: string;
  contactId?: string | null;
  debit: unknown;
  credit: unknown;
  description?: string | null;
}

export function reverseJournalLines(
  lines: JournalLineLike[],
  transactionNo: string,
): Array<{
  accountId: string;
  contactId: string | null;
  debit: number;
  credit: number;
  description: string;
}> {
  return lines
    .map((line) => ({
      accountId: line.accountId,
      contactId: line.contactId ?? null,
      debit: Number(line.credit) || 0,
      credit: Number(line.debit) || 0,
      description: `Pembatalan ${transactionNo}${line.description ? ` — ${line.description}` : ""}`,
    }))
    .filter((line) => line.debit > 0 || line.credit > 0);
}

export function isBalanced(lines: Array<{ debit: number; credit: number }>): boolean {
  const debit = lines.reduce((sum, line) => sum + line.debit, 0);
  const credit = lines.reduce((sum, line) => sum + line.credit, 0);
  return lines.length >= 2 && Math.abs(debit - credit) <= 0.01;
}
