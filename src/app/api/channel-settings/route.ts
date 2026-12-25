import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getChannelSettings, saveChannelSettings, stripVariantOptionChannelVisibility, ChannelSettingsPayload, DEFAULT_CHANNEL_SETTINGS } from "@/lib/channel-settings-server";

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

async function rescaleInventoryForConversions(
  companyId: string,
  previous: ChannelSettingsPayload["unitConversions"] = {},
  next: ChannelSettingsPayload["unitConversions"] = {}
) {
  const productIds = new Set([...Object.keys(previous), ...Object.keys(next)]);

  for (const productId of productIds) {
    const oldFactor = previous[productId]?.conversionFactor ?? 1;
    const newFactor = next[productId]?.conversionFactor ?? 1;
    if (oldFactor <= 0 || newFactor <= 0 || oldFactor === newFactor) continue;

    const ratio = newFactor / oldFactor;
    const stocks = await prisma.warehouseStock.findMany({
      where: { productId, warehouse: { companyId } },
      select: { id: true, qtyOnHand: true, avgCost: true },
    });

    for (const stock of stocks) {
      const qtyOnHand = Number(stock.qtyOnHand) * ratio;
      const avgCost = Number(stock.avgCost) / ratio;
      // Baris 0/0 tidak berubah oleh rescale — jangan tulis
      // (hemat rows-written D1).
      if (qtyOnHand === Number(stock.qtyOnHand) && avgCost === Number(stock.avgCost)) continue;
      await prisma.warehouseStock.update({
        where: { id: stock.id },
        data: { qtyOnHand, avgCost },
      });
    }

    const movements = await prisma.stockMovement.findMany({
      where: { productId, warehouse: { companyId }, sourceType: "PURCHASE" },
      select: { id: true, unitCost: true },
    });

    for (const movement of movements) {
      const unitCost = Number(movement.unitCost) / ratio;
      if (unitCost === Number(movement.unitCost)) continue;
      await prisma.stockMovement.update({
        where: { id: movement.id },
        data: { unitCost },
      });
    }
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

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = (await req.json()) as ChannelSettingsPayload;
    if (body.paymentAccountMappings) {
      await validatePaymentMappings(session.companyId, body.paymentAccountMappings);
    }
    // Preserve unitConversions & recipes if caller (e.g. ChannelSettingsClient) didn't send them
    const existing = await getChannelSettings(session.companyId);
    const merged: ChannelSettingsPayload = {
      ...body,
      // Tampil per channel cukup di grup; data lama per opsi dibersihkan.
      variantGroups: stripVariantOptionChannelVisibility(body.variantGroups),
      unitConversions: body.unitConversions ?? existing.unitConversions ?? {},
      recipes: body.recipes ?? existing.recipes ?? {},
      upPrices: body.upPrices ?? existing.upPrices ?? {},
      productChannelVisibility: body.productChannelVisibility ?? existing.productChannelVisibility ?? {},
      minStocks: body.minStocks ?? existing.minStocks ?? {},
      paymentAccountMappings: body.paymentAccountMappings ?? existing.paymentAccountMappings ?? {},
    };
    await saveChannelSettings(session.companyId, merged);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menyimpan." },
      { status: 400 }
    );
  }
}

export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const patch = (await req.json()) as Partial<ChannelSettingsPayload>;
    if (patch.paymentAccountMappings) {
      await validatePaymentMappings(session.companyId, patch.paymentAccountMappings);
    }
    const existing = await getChannelSettings(session.companyId);
    const merged: ChannelSettingsPayload = {
      ...existing,
      ...patch,
      // Tampil per channel cukup di grup; data lama per opsi dibersihkan.
      variantGroups: stripVariantOptionChannelVisibility(
        patch.variantGroups ?? existing.variantGroups
      ),
      // PATCH parsial tanpa field ini tidak menghapus visibilitas;
      // PATCH yang mengirimnya mengganti map itu utuh.
      productChannelVisibility:
        patch.productChannelVisibility ?? existing.productChannelVisibility ?? {},
    };
    if (patch.unitConversions) {
      await rescaleInventoryForConversions(
        session.companyId,
        existing.unitConversions ?? {},
        merged.unitConversions ?? {}
      );
    }
    await saveChannelSettings(session.companyId, merged);
    return NextResponse.json({ ok: true, settings: merged });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menyimpan." },
      { status: 400 }
    );
  }
}
