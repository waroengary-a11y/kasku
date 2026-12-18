import { CHANNEL_IDS, type ChannelId } from "@/lib/channel-settings";

export const EMPLOYEE_PAGE_PERMISSIONS = [
  { key: "dashboard", label: "Beranda" },
  { key: "sales", label: "Penjualan" },
  { key: "purchases", label: "Pembelian" },
  { key: "pos", label: "Kasir POS" },
  { key: "attendance", label: "Kehadiran" },
  { key: "payroll", label: "Penggajian" },
  { key: "shifts", label: "Riwayat Shift" },
  { key: "expenses", label: "Biaya" },
  { key: "products", label: "Produk" },
  { key: "inventory", label: "Inventori" },
  { key: "recipes", label: "Resep Menu" },
  { key: "conversions", label: "Konversi Satuan" },
  { key: "contacts", label: "Kontak" },
  { key: "cashBank", label: "Kas & Bank" },
  { key: "accounts", label: "Akun" },
  { key: "journals", label: "Jurnal Umum" },
  { key: "reports", label: "Laporan" },
  { key: "settings", label: "Pengaturan" },
  { key: "paymentMapping", label: "Pemetaan Pembayaran" },
  { key: "channelSettings", label: "Pengaturan Promo" },
  { key: "companies", label: "Daftar Perusahaan" },
] as const;

export type PagePermission = (typeof EMPLOYEE_PAGE_PERMISSIONS)[number]["key"];
export type PermissionMap = Record<PagePermission, boolean>;

export function parseEmployeeSalesChannels(value: string | null | undefined): ChannelId[] {
  try {
    const parsed: unknown = JSON.parse(value || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [...CHANNEL_IDS];
    const channels = (parsed as Record<string, unknown>).salesChannels;
    if (!Array.isArray(channels)) return [...CHANNEL_IDS];
    const allowed = channels.filter((channel): channel is ChannelId => CHANNEL_IDS.includes(channel as ChannelId));
    return allowed.length ? allowed : [];
  } catch {
    return [...CHANNEL_IDS];
  }
}

export const DEFAULT_EMPLOYEE_PERMISSIONS: PermissionMap = Object.fromEntries(
  EMPLOYEE_PAGE_PERMISSIONS.map(({ key }) => [key, true]),
) as PermissionMap;

export function parsePermissionMap(value: string | null | undefined): Partial<Record<PagePermission, boolean>> {
  try {
    const parsed: unknown = JSON.parse(value || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Partial<PermissionMap> = {};
    for (const { key } of EMPLOYEE_PAGE_PERMISSIONS) {
      const item = (parsed as Record<string, unknown>)[key];
      if (typeof item === "boolean") result[key] = item;
    }
    const legacy = parsed as Record<string, unknown>;
    if (typeof result.purchases !== "boolean" && typeof legacy.purchase === "boolean") {
      result.purchases = legacy.purchase;
    }
    if (legacy.accounting === true) {
      result.cashBank ??= true;
      result.accounts ??= true;
      result.journals ??= true;
    }
    return result;
  } catch {
    return {};
  }
}

export function hasPagePermission(value: string | null | undefined, permission: PagePermission) {
  const parsed = parsePermissionMap(value);
  // Existing employee roles with an empty permissions object retain their prior access.
  if (Object.keys(parsed).length === 0) return true;
  return parsed[permission] === true;
}

export function getFirstAllowedPage(value: string | null | undefined) {
  const parsed = parsePermissionMap(value);
  if (Object.keys(parsed).length === 0 || parsed.dashboard) return "/home";
  const paths: Partial<Record<PagePermission, string>> = {
    pos: "/kasir",
    attendance: "/kehadiran",
    payroll: "/penggajian",
    shifts: "/riwayat-shift",
    sales: "/penjualan",
    purchases: "/pembelian",
    expenses: "/biaya",
    products: "/produk",
    inventory: "/inventori",
    recipes: "/resep",
    conversions: "/konversi",
    contacts: "/kontak",
    cashBank: "/kas-bank",
    accounts: "/akun",
    journals: "/jurnal",
    reports: "/laporan",
    settings: "/pengaturan",
    paymentMapping: "/pengaturan/pemetaan-pembayaran",
    channelSettings: "/pengaturan/promo",
    companies: "/perusahaan",
  };
  for (const { key } of EMPLOYEE_PAGE_PERMISSIONS) {
    if (parsed[key] && paths[key]) return paths[key]!;
  }
  return "/login";
}
