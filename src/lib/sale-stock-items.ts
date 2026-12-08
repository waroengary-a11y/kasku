import { getChannelSettings } from "./channel-settings-server";
import { prisma } from "./prisma";
import { expandRecipeItems, resolveStockUnitCost } from "./recipe-expansion";
import { getLatestPurchaseCosts } from "./stock-cost";

export async function getSaleStockItems(companyId: string, items: ReadonlyArray<{
  productId?: string | null;
  qty: unknown;
}>, warehouseId?: string) {
  const { recipes, unitConversions } = await getChannelSettings(companyId);
  // Urai resep bertingkat (paket -> menu -> bahan baku) sampai daun.
  const quantities = expandRecipeItems(items, recipes ?? {});
  const productIds = Array.from(quantities.keys());
  const [products, latestPurchaseCosts] = await Promise.all([
    prisma.product.findMany({
      where: { companyId, trackInventory: true, id: { in: productIds } },
      select: { id: true, name: true, buyPrice: true },
    }),
    // Fallback biaya: harga pembelian terakhir di gudang transaksi
    // (bila gudangnya diketahui), sebelum master buyPrice.
    warehouseId
      ? getLatestPurchaseCosts(warehouseId, productIds)
      : Promise.resolve(new Map<string, number>()),
  ]);
  return products.map(product => ({
    productId: product.id,
    description: product.name,
    qty: quantities.get(product.id)!,
    // unitCost = fallback berlapis per satuan stok: pembelian terakhir,
    // lalu buyPrice master (dikonversi). avgCost stok ditangani pemanggil
    // (prioritas di atas fallback ini).
    unitCost: resolveStockUnitCost({
      latestPurchaseCost: latestPurchaseCosts.get(product.id),
      buyPrice: Number(product.buyPrice),
      conversionFactor: unitConversions?.[product.id]?.conversionFactor,
    }),
  }));
}
