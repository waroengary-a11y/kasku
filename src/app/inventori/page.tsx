import { AppShell } from "@/components/AppShell";
import { InventoryClient } from "@/components/InventoryClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { stockCostKey } from "@/lib/stock-cost";
import { resolveStockUnitCost } from "@/lib/recipe-expansion";

export default async function InventoryPage() {
  const { session, company } = await requirePageSession("inventory");
  const today = new Date().toISOString().slice(0, 10);

  const [stocks, movements, warehouses, products, channelSettings, latestPurchases] = await Promise.all([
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
    // Harga pembelian terakhir per gudang+produk (per satuan stok) —
    // lapis kedua biaya TURUNAN tampilan (setelah avgCost, sebelum
    // buyPrice terkonversi) bila avgCost baris stok 0.
    prisma.stockMovement.findMany({
      where: { sourceType: "PURCHASE", warehouse: { companyId: company.id } },
      orderBy: [{ movementDate: "desc" }, { id: "desc" }],
      select: { warehouseId: true, productId: true, unitCost: true },
    }),
  ]);

  const latestPurchaseByStock = new Map<string, number>();
  for (const m of latestPurchases) {
    const key = stockCostKey(m.warehouseId, m.productId);
    if (latestPurchaseByStock.has(key)) continue;
    const cost = Number(m.unitCost) || 0;
    if (cost > 0) latestPurchaseByStock.set(key, cost);
  }
  // avgCost tampil: prioritas generik yang sama dengan jalur transaksi
  // untuk SEMUA produk — avgCost DB > pembelian terakhir di gudang tsb >
  // buyPrice master terkonversi; 0 hanya bila tidak ada sumber biaya
  // sama sekali. DB tidak diubah.
  const displayAvgCost = (
    warehouseId: string,
    productId: string,
    avgCost: number,
    buyPrice?: number | null,
  ) =>
    resolveStockUnitCost({
      avgCost,
      latestPurchaseCost: latestPurchaseByStock.get(stockCostKey(warehouseId, productId)),
      buyPrice,
      conversionFactor: channelSettings.unitConversions?.[productId]?.conversionFactor,
    });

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
          avgCost: displayAvgCost(s.warehouseId, s.productId, Number(s.avgCost), Number(s.product.buyPrice)),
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
