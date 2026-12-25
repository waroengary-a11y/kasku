// Logika murni pembayaran tagihan (tanpa DB, bisa diuji lokal):
// Total Dibayar = nilai yang dialokasikan ke tagihan (mengurangi
// Sisa Tagihan). Pemotongan mengurangi uang yang benar-benar
// masuk/keluar kas: kas = Total Dibayar - Pemotongan, selisihnya
// dijurnal ke akun pemotongan pilihan user.

export interface PaymentTotals {
  /** Nilai alokasi ke tagihan (mengurangi sisa). */
  allocated: number;
  /** Pemotongan (0 bila tidak ada). */
  deduction: number;
  /** Uang kas/bank yang benar-benar bergerak. */
  cash: number;
}

export function computePaymentTotals(
  amount: number,
  deduction: number,
  balanceDue: number
): PaymentTotals {
  const allocated = Math.max(0, Math.min(Number(amount) || 0, Number(balanceDue) || 0));
  const ded = Math.max(0, Math.min(Number(deduction) || 0, allocated));
  return { allocated, deduction: ded, cash: allocated - ded };
}

export function validatePaymentInput(input: {
  amount: number;
  deduction: number;
  deductionAccountId?: string | null;
}): string | null {
  if (!(Number(input.amount) > 0)) return "Total Dibayar wajib lebih dari 0.";
  if (Number(input.deduction) < 0) return "Pemotongan tidak boleh negatif.";
  if (Number(input.deduction) > Number(input.amount)) {
    return "Pemotongan tidak boleh melebihi Total Dibayar.";
  }
  if (Number(input.deduction) > 0 && !input.deductionAccountId) {
    return "Pilih akun pemotongan terlebih dahulu.";
  }
  return null;
}

export interface PaymentJournalLine {
  accountId: string;
  contactId: string;
  debit: number;
  credit: number;
  description: string;
}

/** Terima pembayaran penjualan: Dr Kas (net) + Dr Akun Pemotongan, Cr Piutang (gross). */
export function salesPaymentJournalLines(params: {
  cashAccountId: string;
  arAccountId: string;
  deductionAccountId?: string | null;
  contactId: string;
  invoiceNo: string;
  totals: PaymentTotals;
}): PaymentJournalLine[] {
  const { totals } = params;
  const lines: PaymentJournalLine[] = [];
  if (totals.cash > 0) {
    lines.push({
      accountId: params.cashAccountId,
      contactId: params.contactId,
      debit: totals.cash,
      credit: 0,
      description: `Terima pembayaran ${params.invoiceNo}`,
    });
  }
  if (totals.deduction > 0 && params.deductionAccountId) {
    lines.push({
      accountId: params.deductionAccountId,
      contactId: params.contactId,
      debit: totals.deduction,
      credit: 0,
      description: `Pemotongan pembayaran ${params.invoiceNo}`,
    });
  }
  lines.push({
    accountId: params.arAccountId,
    contactId: params.contactId,
    debit: 0,
    credit: totals.allocated,
    description: `Pelunasan piutang ${params.invoiceNo}`,
  });
  return lines;
}

/** Bayar tagihan pembelian: Dr Utang (gross), Cr Kas (net) + Cr Akun Pemotongan. */
export function purchasePaymentJournalLines(params: {
  cashAccountId: string;
  apAccountId: string;
  deductionAccountId?: string | null;
  contactId: string;
  billNo: string;
  totals: PaymentTotals;
}): PaymentJournalLine[] {
  const { totals } = params;
  const lines: PaymentJournalLine[] = [
    {
      accountId: params.apAccountId,
      contactId: params.contactId,
      debit: totals.allocated,
      credit: 0,
      description: `Pelunasan utang ${params.billNo}`,
    },
  ];
  if (totals.cash > 0) {
    lines.push({
      accountId: params.cashAccountId,
      contactId: params.contactId,
      debit: 0,
      credit: totals.cash,
      description: `Bayar tagihan ${params.billNo}`,
    });
  }
  if (totals.deduction > 0 && params.deductionAccountId) {
    lines.push({
      accountId: params.deductionAccountId,
      contactId: params.contactId,
      debit: 0,
      credit: totals.deduction,
      description: `Pemotongan pembayaran ${params.billNo}`,
    });
  }
  return lines;
}

/** Format nomor pembayaran berikutnya dari urutan PAY (pratinjau). */
export function formatPaymentNo(
  seq: { prefix: string; nextNumber: number; padding: number } | null
): string {
  if (!seq) return "PAY-0001";
  return `${seq.prefix}${String(seq.nextNumber).padStart(seq.padding, "0")}`;
}
