import { AppShell } from "@/components/AppShell";
import { KonversiClient } from "@/components/KonversiClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";

export default async function KonversiPage() {
  const { session, company } = await requirePageSession("conversions");

  const [products, channelSettings] = await Promise.all([
    prisma.product.findMany({
      where: { companyId: company.id },
      orderBy: { name: "asc" },
    }),
    getChannelSettings(company.id),
  ]);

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
      />
    </AppShell>
  );
}
