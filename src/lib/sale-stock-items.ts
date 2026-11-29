import { getChannelSettings } from "./channel-settings-server";
import { prisma } from "./prisma";

export async function getSaleStockItems(companyId: string, items: ReadonlyArray<{
  productId?: string | null;
  qty: unknown;
}>) {
  const { recipes, unitConversions } = await getChannelSettings(companyId);
  const quantities = new Map<string, number>();
  for (const item of items) {
    if (!item.productId) continue;
    const recipe = recipes?.[item.productId];
    const ingredients = recipe?.length ? recipe : [{ ingredientProductId: item.productId, qtyPerPortion: 1 }];
    for (const { ingredientProductId, qtyPerPortion } of ingredients) {
      const used = Number(item.qty) * qtyPerPortion;
      quantities.set(ingredientProductId, (quantities.get(ingredientProductId) ?? 0) + used);
    }
  }
  const products = await prisma.product.findMany({
    where: { companyId, trackInventory: true, id: { in: Array.from(quantities.keys()) } },
    select: { id: true, name: true, buyPrice: true },
  });
  return products.map(product => ({
    productId: product.id,
    description: product.name,
    qty: quantities.get(product.id)!,
    unitCost: Number(product.buyPrice) / (unitConversions?.[product.id]?.conversionFactor || 1),
  }));
}
