import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getChannelSettings, saveChannelSettings, ChannelSettingsPayload } from "@/lib/channel-settings-server";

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
      await prisma.warehouseStock.update({
        where: { id: stock.id },
        data: {
          qtyOnHand: Number(stock.qtyOnHand) * ratio,
          avgCost: Number(stock.avgCost) / ratio,
        },
      });
    }

    const movements = await prisma.stockMovement.findMany({
      where: { productId, warehouse: { companyId }, sourceType: "PURCHASE" },
      select: { id: true, unitCost: true },
    });

    for (const movement of movements) {
      await prisma.stockMovement.update({
        where: { id: movement.id },
        data: { unitCost: Number(movement.unitCost) / ratio },
      });
    }
  }
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const settings = await getChannelSettings(session.companyId);
  return NextResponse.json({ settings });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = (await req.json()) as ChannelSettingsPayload;
    // Preserve unitConversions & recipes if caller (e.g. ChannelSettingsClient) didn't send them
    const existing = await getChannelSettings(session.companyId);
    const merged: ChannelSettingsPayload = {
      ...body,
      unitConversions: body.unitConversions ?? existing.unitConversions ?? {},
      recipes: body.recipes ?? existing.recipes ?? {},
      minStocks: body.minStocks ?? existing.minStocks ?? {},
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
    const existing = await getChannelSettings(session.companyId);
    const merged: ChannelSettingsPayload = {
      ...existing,
      ...patch,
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
