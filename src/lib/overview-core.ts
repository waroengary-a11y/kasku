// Tipe + hitungan murni Overview Penjualan/Pembelian (pola Kledo).
// Server mengisi agregat per periode (Hari/Bulan/Tahun) dalam satu
// bootstrap; client hanya berganti periode tanpa request tambahan.

export type OverviewKind = "sales" | "purchases";
export type OverviewPeriod = "day" | "month" | "year";

export interface OverviewKpi {
  total: number;
  totalCount: number;
  totalPrev: number;
  payments: number;
  paymentsCount: number;
  paymentsPrev: number;
  unpaid: number;
  unpaidCount: number;
  overdue: number;
  overdueCount: number;
  paidRatio: number;
}

export interface OverviewBucket {
  label: string;
  total: number;
  payments: number;
}

export interface OverviewTopRow {
  name: string;
  qty: number;
  total: number;
}

export interface OverviewPeriodData {
  kpi: OverviewKpi;
  buckets: OverviewBucket[];
  topProducts: OverviewTopRow[];
  topContacts: OverviewTopRow[];
}

export interface OverviewData {
  kind: OverviewKind;
  periods: Record<OverviewPeriod, OverviewPeriodData>;
  unfinished: { label: string; count: number; href: string }[];
}

export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export function formatPercentId(value: number | null): string {
  if (value === null) return "baru";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1).replace(".", ",")}%`;
}

export function jakartaTodayString(now = new Date()): string {
  return new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

export interface PeriodRange {
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
}

function addDays(dateOnly: string, days: number): string {
  const d = new Date(`${dateOnly}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function periodRange(period: OverviewPeriod, today = jakartaTodayString()): PeriodRange {
  if (period === "day") {
    const prev = addDays(today, -1);
    return { from: today, to: today, prevFrom: prev, prevTo: prev };
  }
  if (period === "month") {
    const [y, m] = today.split("-").map(Number);
    const from = `${y}-${String(m).padStart(2, "0")}-01`;
    const prevDate = new Date(Date.UTC(y, m - 2, 1));
    const prevFrom = prevDate.toISOString().slice(0, 10);
    const prevTo = addDays(from, -1);
    return { from, to: today, prevFrom, prevTo };
  }
  const y = Number(today.slice(0, 4));
  return {
    from: `${y}-01-01`,
    to: today,
    prevFrom: `${y - 1}-01-01`,
    prevTo: `${y - 1}-12-31`,
  };
}

export function bucketLabels(period: OverviewPeriod, today = jakartaTodayString()): string[] {
  if (period === "day") return Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}.00`);
  if (period === "month") {
    const days = Number(today.slice(8, 10));
    return Array.from({ length: days }, (_, i) => String(i + 1));
  }
  return ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"].slice(
    0,
    Number(today.slice(5, 7)),
  );
}

export function bucketIndex(period: OverviewPeriod, iso: string): number {
  const jakarta = new Date(new Date(iso).getTime() + 7 * 3_600_000);
  if (period === "day") return jakarta.getUTCHours();
  if (period === "month") return jakarta.getUTCDate() - 1;
  return jakarta.getUTCMonth();
}
