// Aturan murni edit pembayaran transaksi POS (tanpa DB) — server + tes.

import { PosVoidError, type PosVoidActor, type PosVoidTransaction } from "./pos-void-core";

export const EDITABLE_PAYMENT_METHODS = ["Tunai", "QRIS", "Transfer Bank"] as const;
export type EditablePaymentMethod = (typeof EDITABLE_PAYMENT_METHODS)[number];

export interface PaymentLeg {
  method: string;
  amount: number;
  cashAccountId: string;
  cashAccountName?: string | null;
}

export function assertPaymentEditReason(reason: unknown): string {
  const normalized = typeof reason === "string" ? reason.trim().replace(/\s+/g, " ") : "";
  if (normalized.length < 3) throw new PosVoidError("Alasan edit pembayaran wajib diisi.", 400);
  if (normalized.length > 300) throw new PosVoidError("Alasan edit pembayaran maksimal 300 karakter.", 400);
  return normalized;
}

/** Kasir hanya transaksi sendiri pada shift OPEN aktifnya; Owner semua.
 * Channel online (GoFood/GrabFood/ShopeeFood) tidak bisa diedit: uangnya
 * piutang platform, bukan kas/QRIS toko — koreksinya lewat Kas & Bank
 * saat platform membayar, bukan mengubah metode transaksi. */
export function assertCanEditPosPayment(input: {
  actor: PosVoidActor;
  transaction: PosVoidTransaction;
  activeShiftId: string | null;
}): void {
  const { actor, transaction, activeShiftId } = input;
  if (transaction.channelId !== "offline") {
    throw new PosVoidError(
      "Pembayaran channel online tidak bisa diedit: uangnya piutang platform, bukan kas/QRIS toko. Koreksi dilakukan Owner di Kas & Bank saat platform membayar.",
      409,
    );
  }
  if (actor.isOwner) return;
  if (!actor.hasPosPermission) throw new PosVoidError("Tidak memiliki akses Kasir POS.", 403);
  if (transaction.cashierId !== actor.userId) {
    throw new PosVoidError("Kasir hanya bisa mengedit pembayaran transaksi sendiri.", 403);
  }
  if (!activeShiftId || transaction.shiftId !== activeShiftId) {
    throw new PosVoidError(
      "Pembayaran hanya bisa diedit kasir pada shift aktifnya. Minta Owner bila shift sudah tutup.",
      403,
    );
  }
}

export function paymentEditEligibility(input: {
  actor: PosVoidActor;
  transaction: PosVoidTransaction;
  activeShiftId: string | null;
}): { canEditPayment: boolean; editPaymentReason: string | null } {
  try {
    assertCanEditPosPayment(input);
    return { canEditPayment: true, editPaymentReason: null };
  } catch (err) {
    return {
      canEditPayment: false,
      editPaymentReason: err instanceof Error ? err.message : "Pembayaran tidak bisa diedit.",
    };
  }
}

/** Validasi kaki pembayaran baru: metode dikenal, satu metode satu kaki,
 * nominal bulat > 0, akun terisi, total persis sama total transaksi. */
export function validatePaymentLegs(raw: unknown, grandTotal: number): PaymentLeg[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new PosVoidError("Isi minimal satu baris pembayaran.", 400);
  }
  if (raw.length > EDITABLE_PAYMENT_METHODS.length) {
    throw new PosVoidError("Terlalu banyak baris pembayaran.", 400);
  }
  const seen = new Set<string>();
  const legs: PaymentLeg[] = [];
  for (const item of raw) {
    const leg = (item ?? {}) as { method?: unknown; amount?: unknown; cashAccountId?: unknown };
    const method = typeof leg.method === "string" ? leg.method : "";
    if (!EDITABLE_PAYMENT_METHODS.includes(method as EditablePaymentMethod)) {
      throw new PosVoidError("Metode pembayaran harus Tunai, QRIS, atau Transfer Bank.", 400);
    }
    if (seen.has(method)) {
      throw new PosVoidError(`Metode ${method} dipakai dua kali. Satu metode satu baris pembayaran.`, 400);
    }
    seen.add(method);
    const amount = Number(leg.amount);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new PosVoidError(`Nominal ${method} harus bilangan bulat lebih dari 0.`, 400);
    }
    const cashAccountId = typeof leg.cashAccountId === "string" ? leg.cashAccountId : "";
    if (!cashAccountId) throw new PosVoidError(`Akun kas/bank untuk ${method} wajib dipilih.`, 400);
    legs.push({ method, amount, cashAccountId });
  }
  const total = legs.reduce((sum, leg) => sum + leg.amount, 0);
  if (total !== Math.round(grandTotal)) {
    throw new PosVoidError(
      `Total pembayaran Rp ${total.toLocaleString("id-ID")} harus sama persis dengan total transaksi Rp ${Math.round(grandTotal).toLocaleString("id-ID")}.`,
      400,
    );
  }
  return legs;
}

export function samePaymentLegs(a: PaymentLeg[], b: PaymentLeg[]): boolean {
  const key = (legs: PaymentLeg[]) =>
    legs.map((l) => `${l.method}|${l.cashAccountId}|${Math.round(l.amount)}`).sort().join(";");
  return key(a) === key(b);
}

export function describePaymentLegs(legs: PaymentLeg[]): string {
  return legs
    .map((l) => `${l.method} Rp ${Math.round(l.amount).toLocaleString("id-ID")}${l.cashAccountName ? ` (${l.cashAccountName})` : ""}`)
    .join(" + ");
}

/** Jurnal reklasifikasi pembayaran: kredit akun kaki lama (pembayaran
 * lama dibalik), debit akun kaki baru (pembayaran baru dicatat).
 * Penjualan/HPP/stok tidak disentuh; total debit = kredit = grandTotal. */
export function paymentEditJournalLines(input: {
  transactionNo: string;
  oldLegs: PaymentLeg[];
  newLegs: PaymentLeg[];
  contactId: string | null;
}): Array<{ accountId: string; contactId: string | null; debit: number; credit: number; description: string }> {
  return [
    ...input.newLegs.map((leg) => ({
      accountId: leg.cashAccountId,
      contactId: input.contactId,
      debit: Math.round(leg.amount),
      credit: 0,
      description: `Edit pembayaran ${input.transactionNo} — ${leg.method} (baru)`,
    })),
    ...input.oldLegs.map((leg) => ({
      accountId: leg.cashAccountId,
      contactId: input.contactId,
      debit: 0,
      credit: Math.round(leg.amount),
      description: `Edit pembayaran ${input.transactionNo} — ${leg.method} (lama dibalik)`,
    })),
  ];
}
