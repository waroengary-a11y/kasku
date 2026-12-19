import { AppShell } from "@/components/AppShell";
import { PusatHargaClient } from "@/components/PusatHargaClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";

export default async function PusatHargaPage() {
  const { session, company } = await requirePageSession("products");

  const [products, channelSettings, stocks, latestPurchases] = await Promise.all([
    prisma.product.findMany({
      where: { companyId: company.id },
      orderBy: { name: "asc" },
    }),
    getChannelSettings(company.id),
    prisma.warehouseStock.findMany({
      where: { warehouse: { companyId: company.id } },
      select: { productId: true, avgCost: true, qtyOnHand: true },
    }),
    prisma.stockMovement.findMany({
      where: { sourceType: "PURCHASE", product: { companyId: company.id } },
      orderBy: { movementDate: "desc" },
      select: { productId: true, unitCost: true },
    }),
  ]);

  const stockAvgCosts: Record<string, number> = {};
  for (const s of stocks) {
    const avg = Number(s.avgCost);
    if (avg > 0 && (!stockAvgCosts[s.productId] || Number(s.qtyOnHand) > 0)) {
      stockAvgCosts[s.productId] = avg;
    }
  }

  const latestPurchaseCosts: Record<string, number> = {};
  for (const movement of latestPurchases) {
    if (!(movement.productId in latestPurchaseCosts)) {
      latestPurchaseCosts[movement.productId] = Number(movement.unitCost);
    }
  }

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo}>
      <PusatHargaClient
        initialProducts={products.map((p) => ({
          id: p.id,
          name: p.name,
          sku: p.sku,
          unit: p.unit,
          buyPrice: Number(p.buyPrice),
          sellPrice: Number(p.sellPrice),
          isPurchased: p.isPurchased,
          isSold: p.isSold,
          trackInventory: p.trackInventory,
          categoryId: p.categoryId,
        }))}
        initialRecipes={channelSettings.recipes ?? {}}
        initialUnitConversions={channelSettings.unitConversions ?? {}}
        initialUpPrices={channelSettings.upPrices ?? {}}
        initialProductChannelVisibility={channelSettings.productChannelVisibility ?? {}}
        initialStrikePromos={channelSettings.strikePromos ?? {}}
        stockAvgCosts={stockAvgCosts}
        latestPurchaseCosts={latestPurchaseCosts}
      />
    </AppShell>
  );
}
