import { AppShell } from "@/components/AppShell";
import { KonversiClient } from "@/components/KonversiClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { getCatalogCosts } from "@/lib/stock-cost";



export default async function KonversiPage() {
  const { session, company } = await requirePageSession("conversions");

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
      <KonversiClient
        initialProducts={products.map((p) => ({
          id: p.id,
          name: p.name,
          unit: p.unit,
          buyPrice: Number(p.buyPrice),
          isPurchased: p.isPurchased,
          trackInventory: p.trackInventory,
        }))}
        initialUnitConversions={channelSettings.unitConversions ?? {}}
        stockAvgCosts={stockAvgCosts}
        latestPurchaseCosts={latestPurchaseCosts}
      />
    </AppShell>
  );
}
