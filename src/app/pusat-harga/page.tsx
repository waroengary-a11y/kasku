import { AppShell } from "@/components/AppShell";
import { PusatHargaClient } from "@/components/PusatHargaClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { getCatalogCosts } from "@/lib/stock-cost";
import { hasPagePermission } from "@/lib/permissions";

export default async function PusatHargaPage() {
  const { session, company, isOwner, permissions } = await requirePageSession("products");

  const [products, channelSettings, costs] = await Promise.all([
    prisma.product.findMany({
      where: { companyId: company.id },
      orderBy: { name: "asc" },
    }),
    getChannelSettings(company.id),
    getCatalogCosts(company.id),
  ]);

  const { stockAvgCosts, latestPurchaseCosts } = costs;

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
        canEditFees={isOwner || hasPagePermission(permissions, "channelSettings")}
        initialFees={channelSettings.productPrices}
        initialStrikePromos={channelSettings.strikePromos ?? {}}
        stockAvgCosts={stockAvgCosts}
        latestPurchaseCosts={latestPurchaseCosts}
      />
    </AppShell>
  );
}
