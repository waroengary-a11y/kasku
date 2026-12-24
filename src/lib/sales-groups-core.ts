import { jakartaToday, parseDateOnly } from "@/lib/cash-bank-core";

// Logika murni kumpulan Penjualan per channel per tanggal (tanpa DB,
// supaya bisa diuji lokal). Server-nya di sales-groups.ts.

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
  date: string;
  groups: SalesGroup[];
  grandTotal: number;
  grandCount: number;
}

export interface PosAggRow { channelId: string; total: number; count: number }
export interface PaymentAggRow { channelId: string; method: string; total: number; count: number }
export interface ManualAggRow { total: number; count: number }

/**
 * Susun grup dari hasil aggregate. Metode pembayaran channel online
 * tidak punya baris Payment (piutang platform), jadi rincian metodenya
 * = nama channel sebesar total grup. Offline dari baris Payment
 * (split Tunai+QRIS terpisah per kaki).
 */
export function buildSalesGroups(
  date: string,
  posAgg: PosAggRow[],
  paymentAgg: PaymentAggRow[],
  manualAgg: ManualAggRow,
): SalesGroupsResult {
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
    date,
    groups,
    grandTotal: groups.reduce((s, g) => s + g.total, 0),
    grandCount: groups.reduce((s, g) => s + g.count, 0),
  };
}

export function normalizeSalesGroupDate(value: string | null | undefined): string {
  return value && parseDateOnly(value) ? value : jakartaToday();
}

