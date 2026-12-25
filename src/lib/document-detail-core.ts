// Logika murni halaman Detail Tagihan pola Kledo (referensi screenshot
// user 2026-12-25): format tanggal DD/MM/YYYY, diskon per item turunan
// dari lineTotal, baris pembayaran per akun di ringkasan, tautan
// WhatsApp Kirim Tagihan, dan label Pantau log. Tanpa akses DB —
// diuji scripts/test-document-detail.ts.

export function formatDDMMYYYY(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  // Tanggal transaksi disimpan tengah malam UTC; pakai komponen UTC
  // agar tidak bergeser hari di zona waktu mana pun.
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

const MONTHS_ID = [
  "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
  "Jul", "Agu", "Sep", "Okt", "Nov", "Des",
];

// "25 Des 2026 09:24" waktu Asia/Jakarta, pola baris Pantau referensi.
export function formatPantauTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const jakarta = new Date(d.getTime() + 7 * 3_600_000);
  const hh = String(jakarta.getUTCHours()).padStart(2, "0");
  const mi = String(jakarta.getUTCMinutes()).padStart(2, "0");
  return `${jakarta.getUTCDate()} ${MONTHS_ID[jakarta.getUTCMonth()]} ${jakarta.getUTCFullYear()} ${hh}:${mi}`;
}

// Diskon item tidak disimpan per baris; diturunkan dari
// lineTotal = qty*harga*(1-diskon/100)*(1+pajak/100).
export function itemDiscountPct(
  qty: number,
  unitPrice: number,
  taxRate: number,
  lineTotal: number,
): number {
  const before = Number(qty) * Number(unitPrice);
  if (!(before > 0)) return 0;
  const afterDiscount = Number(lineTotal) / (1 + (Number(taxRate) || 0) / 100);
  const pct = (1 - afterDiscount / before) * 100;
  if (!Number.isFinite(pct)) return 0;
  const rounded = Math.round(pct * 100) / 100;
  return Math.min(100, Math.max(0, rounded));
}

export interface DetailPaymentLike {
  allocatedAmount: number;
  payment: {
    paymentNo: string;
    cashAccountId?: string | null;
    method?: string | null;
  };
}

// Baris ringkasan "Pembayaran {akun}" per pembayaran, urutan sama
// dengan daftar pembayaran yang diberikan (terbaru dulu dari server;
// referensi menampilkan per pembayaran, bukan gabungan).
export function paymentSummaryLines(
  payments: DetailPaymentLike[],
  accountNameById: Map<string, string>,
): Array<{ label: string; amount: number; paymentNo: string }> {
  return payments.map((p) => {
    const accountName =
      (p.payment.cashAccountId && accountNameById.get(p.payment.cashAccountId)) ||
      p.payment.method ||
      "Kas";
    return {
      label: `Pembayaran ${accountName}`,
      amount: Number(p.allocatedAmount) || 0,
      paymentNo: p.payment.paymentNo,
    };
  });
}

export function waNumberOf(phone: string | null | undefined): string {
  return (phone || "").replace(/[^0-9]/g, "").replace(/^0/, "62");
}

// Tautan wa.me Kirim Tagihan: membuka WhatsApp pengguna dengan teks
// tagihan terisi; bukan pengiriman otomatis dari server.
export function kirimTagihanWaUrl(opts: {
  phone?: string | null;
  docNo: string;
  contactName?: string | null;
  grandTotal: number;
  balanceDue: number;
  dueDate?: string | null;
  pageUrl: string;
}): string {
  const money = (v: number) =>
    new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
      maximumFractionDigits: 0,
    }).format(v || 0);
  const lines = [
    `Halo${opts.contactName ? ` ${opts.contactName}` : ""}, berikut tagihan ${opts.docNo}.`,
    `Total: ${money(opts.grandTotal)}`,
    `Sisa tagihan: ${money(opts.balanceDue)}`,
  ];
  if (opts.dueDate) lines.push(`Jatuh tempo: ${formatDDMMYYYY(opts.dueDate)}`);
  lines.push(`Detail: ${opts.pageUrl}`);
  const number = waNumberOf(opts.phone);
  return `https://wa.me/${number}?text=${encodeURIComponent(lines.join("\n"))}`;
}

export interface PantauEntry {
  id: string;
  action: string;
  summary: string | null;
  userName: string | null;
  createdAt: string;
}

export interface PantauData {
  lastChangedBy: string | null;
  lastChangedAt: string | null;
  // true bila berasal dari baris audit; false = pembuat dokumen.
  fromAudit: boolean;
  entries: PantauEntry[];
}

export function pantauHeadline(pantau: PantauData | null | undefined): string | null {
  if (!pantau?.lastChangedAt) return null;
  const verb = pantau.fromAudit ? "Terakhir diubah" : "Dibuat";
  const who = pantau.lastChangedBy ? ` oleh ${pantau.lastChangedBy}` : "";
  return `${verb}${who} pada ${formatPantauTime(pantau.lastChangedAt)}`;
}
