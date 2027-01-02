import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  getChannelSettings, stripVariantOptionChannelVisibility, ChannelSettingsPayload,
  DEFAULT_CHANNEL_SETTINGS, readForUpdate, commitSettings, SettingsConflict, type PriceChange,
} from "@/lib/channel-settings-server";
import { hasPagePermission, type PagePermission } from "@/lib/permissions";

const PAYMENT_METHODS = ["Tunai", "QRIS", "Transfer Bank", "Kartu Debit"] as const;

async function validatePaymentMappings(companyId: string, mappings: Record<string, string>) {
  const accountIds = Object.entries(mappings)
    .filter(([method, accountId]) => PAYMENT_METHODS.includes(method as (typeof PAYMENT_METHODS)[number]) && accountId)
    .map(([, accountId]) => accountId);
  if (Object.keys(mappings).some((method) => !PAYMENT_METHODS.includes(method as (typeof PAYMENT_METHODS)[number]))) {
    throw new Error("Metode pembayaran tidak dikenal.");
  }
  if (accountIds.length === 0) return;
  const validAccounts = await prisma.account.findMany({
    where: { companyId, isCashBank: true, id: { in: accountIds } },
    select: { id: true },
  });
  if (new Set(validAccounts.map((account) => account.id)).size !== new Set(accountIds).size) {
    throw new Error("Pemetaan harus menggunakan akun Kas/Bank milik perusahaan ini.");
  }
}

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const settings = await getChannelSettings(session.companyId);
    return NextResponse.json({ settings });
  } catch (err) {
    // Kegagalan tak terduga (mis. gangguan D1 sesaat pada getSession /
    // query company) JANGAN jadi 500 kosong: helper getChannelSettings
    // memang dirancang mengembalikan default supaya Kasir tidak 500 —
    // kembalikan default di sini. 401 tanpa sesi tetap 401 di atas.
    console.error("[GET /api/channel-settings]", err);
    return NextResponse.json({ settings: DEFAULT_CHANNEL_SETTINGS });
  }
}

// Klien lama mengirim seluruh snapshot, termasuk bagian yang tidak
// sedang diedit. Tolak secara eksplisit agar tidak menimpa data lain.
export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ error: "Muat ulang halaman untuk menyimpan perubahan." }, { status: 409 });
}

const permissions: Record<keyof ChannelSettingsPayload, PagePermission> = {
  unitConversions: "conversions", recipes: "recipes", minStocks: "inventory",
  upPrices: "products", productChannelVisibility: "products", paymentAccountMappings: "paymentMapping",
  channels: "channelSettings", schemes: "channelSettings", productPrices: "channelSettings",
  strikePromos: "channelSettings", variantGroups: "channelSettings", productVariants: "channelSettings",
  promoPrograms: "channelSettings",
};

export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { _expected, _prices = [], ...patch } = (await req.json()) as Partial<ChannelSettingsPayload> & {
      _expected?: Partial<ChannelSettingsPayload>;
      _prices?: PriceChange[];
    };
    const can = (key: PagePermission) => session.roleName === "Owner" || hasPagePermission(session.permissions, key);
    const keys = Object.keys(patch) as (keyof ChannelSettingsPayload)[];
    if (!Array.isArray(_prices) || _prices.some(p => !p || typeof p.id !== "string" ||
        !Number.isFinite(p.before) || !Number.isFinite(p.after) || p.after < 0) ||
        new Set(_prices.map(p => p.id)).size !== _prices.length) {
      throw new Error("Perubahan harga tidak valid.");
    }
    if ((_prices.length && !can("products")) ||
        keys.some(k => !Object.hasOwn(permissions, k) || !can(permissions[k]))) {
      return NextResponse.json({ error: "Tidak memiliki akses untuk menyimpan pengaturan ini." }, { status: 403 });
    }
    for (const key of keys) {
      if (!patch[key] || typeof patch[key] !== "object" ||
          Array.isArray(patch[key]) !== Array.isArray(DEFAULT_CHANNEL_SETTINGS[key])) {
        throw new Error("Format pengaturan tidak valid.");
      }
    }
    if (patch.unitConversions && Object.values(patch.unitConversions).some(value =>
        !value || !Number.isFinite(value.conversionFactor) || value.conversionFactor <= 0)) {
      throw new Error("Faktor konversi harus lebih dari nol.");
    }
    if (patch.paymentAccountMappings) await validatePaymentMappings(session.companyId, patch.paymentAccountMappings);
    const previous = await readForUpdate(session.companyId);
    for (const key of keys) {
      if (!_expected || !Object.hasOwn(_expected, key)) continue;
      const expected = key === "variantGroups"
        ? stripVariantOptionChannelVisibility(_expected.variantGroups) : _expected[key];
      const actual = key === "variantGroups"
        ? stripVariantOptionChannelVisibility(previous.settings.variantGroups) : previous.settings[key];
      if (JSON.stringify(expected) !== JSON.stringify(actual)) {
        throw new SettingsConflict();
      }
    }
    if (patch.variantGroups) patch.variantGroups = stripVariantOptionChannelVisibility(patch.variantGroups);
    const merged = { ...previous.settings, ...patch };
    await commitSettings(session.companyId, previous, merged, _prices);
    return NextResponse.json({ ok: true, settings: merged });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menyimpan." },
      { status: err instanceof SettingsConflict ? 409 : 400 }
    );
  }
}
