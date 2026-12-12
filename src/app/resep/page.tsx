import { AppShell } from "@/components/AppShell";
import { ResepClient } from "@/components/ResepClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { pickLatestPurchaseCosts } from "@/lib/stock-cost";

export default async function ResepPage() {
  const { session, company } = await requirePageSession("recipes");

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
      orderBy: [{ movementDate: "desc" }, { id: "desc" }],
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

  // Harga pembelian terakhir yang BERHARGA per produk (helper bersama):
  // movement terbaru ber-unitCost 0 tidak boleh menutupi pembelian
  // sebelumnya yang berharga.
  const latestPurchaseCosts: Record<string, number> = Object.fromEntries(
    pickLatestPurchaseCosts(latestPurchases),
  );

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo}>
      <ResepClient
        initialProducts={products.map((p) => ({
          id: p.id,
          name: p.name,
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
        stockAvgCosts={stockAvgCosts}
        latestPurchaseCosts={latestPurchaseCosts}
      />
    </AppShell>
  );
}
