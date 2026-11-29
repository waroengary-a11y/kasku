import { AppShell } from "@/components/AppShell";
import { ResepClient } from "@/components/ResepClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";

export default async function ResepPage() {
  const { session, company } = await requirePageSession();

  const [products, channelSettings] = await Promise.all([
    prisma.product.findMany({
      where: { companyId: company.id },
      orderBy: { name: "asc" },
    }),
    getChannelSettings(company.id),
  ]);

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
      />
    </AppShell>
  );
}
