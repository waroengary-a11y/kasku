import { AppShell } from "@/components/AppShell";
import { InventoryClient } from "@/components/InventoryClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";

export default async function InventoryPage() {
  const { session, company } = await requirePageSession("inventory");
  const today = new Date().toISOString().slice(0, 10);

  const [stocks, movements, warehouses, products, channelSettings] = await Promise.all([
    prisma.warehouseStock.findMany({
      where: { warehouse: { companyId: company.id }, product: { isPurchased: true } },
      include: {
        warehouse: { select: { id: true, code: true, name: true } },
        product: { select: { id: true, sku: true, name: true, unit: true, buyPrice: true, sellPrice: true } },
      },
      orderBy: [{ product: { name: "asc" } }],
    }),
    prisma.stockMovement.findMany({
      where: { warehouse: { companyId: company.id } },
      include: {
        warehouse: { select: { id: true, name: true } },
        product: { select: { id: true, sku: true, name: true, unit: true } },
      },
      orderBy: { movementDate: "desc" },
      take: 50,
    }),
    prisma.warehouse.findMany({
      where: { companyId: company.id },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    }),
    prisma.product.findMany({
      where: { companyId: company.id, isPurchased: true, trackInventory: true },
      select: { id: true, sku: true, name: true, unit: true, buyPrice: true },
      orderBy: { name: "asc" },
    }),
    getChannelSettings(company.id),
  ]);

  const recipeProductIds = new Set(
    Object.keys(channelSettings.recipes ?? {}).filter(
      (id) => (channelSettings.recipes?.[id]?.length ?? 0) > 0
    )
  );
  const visibleStocks = stocks.filter((s) => !recipeProductIds.has(s.productId));
  const visibleProducts = products.filter((p) => !recipeProductIds.has(p.id));

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo}>
      <InventoryClient
        initialStocks={visibleStocks.map((s) => ({
          id: s.id,
          warehouseId: s.warehouseId,
          productId: s.productId,
          qtyOnHand: Number(s.qtyOnHand),
          avgCost: Number(s.avgCost),
          warehouse: s.warehouse,
          product: {
            ...s.product,
            buyPrice: Number(s.product.buyPrice),
            sellPrice: Number(s.product.sellPrice),
          },
        }))}
        initialMovements={movements.map((m) => ({
          id: m.id,
          sourceType: m.sourceType,
          qtyIn: Number(m.qtyIn),
          qtyOut: Number(m.qtyOut),
          unitCost: Number(m.unitCost),
          movementDate: m.movementDate.toISOString(),
          warehouse: m.warehouse,
          product: m.product,
        }))}
        initialWarehouses={warehouses}
        products={visibleProducts.map((p) => ({ ...p, buyPrice: Number(p.buyPrice) }))}
        initialDate={today}
        unitConversions={channelSettings.unitConversions ?? {}}
        initialMinStocks={channelSettings.minStocks ?? {}}
      />
    </AppShell>
  );
}
