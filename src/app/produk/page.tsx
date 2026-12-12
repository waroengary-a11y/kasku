import { AppShell } from "@/components/AppShell";
import { ProductsClient } from "@/components/ProductsClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { pickLatestPurchaseCosts } from "@/lib/stock-cost";

export default async function ProductsPage() {
  const { session, company } = await requirePageSession("products");

  const [products, categories, accounts, channelSettings, stocks, latestPurchases] = await Promise.all([
    prisma.product.findMany({
      where: { companyId: company.id },
      include: { category: true },
      orderBy: { name: "asc" },
    }),
    prisma.productCategory.findMany({
      where: { companyId: company.id },
      orderBy: { name: "asc" },
    }),
    prisma.account.findMany({
      where: { companyId: company.id },
      select: { id: true, code: true, name: true, category: true },
      orderBy: { code: "asc" },
    }),
    getChannelSettings(company.id),
    // Untuk estimasi HPP resep (meniru halaman Resep): avgCost stok +
    // harga pembelian terakhir per produk.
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
      <ProductsClient
        initialProducts={products.map((p) => ({
          id: p.id,
          imageKey: p.imageKey,
          sku: p.sku,
          barcode: p.barcode,
          name: p.name,
          type: p.type,
          unit: p.unit,
          buyPrice: Number(p.buyPrice),
          sellPrice: Number(p.sellPrice),
          isPurchased: p.isPurchased,
          isSold: p.isSold,
          trackInventory: p.trackInventory,
          purchaseAccountId: p.purchaseAccountId,
          salesAccountId: p.salesAccountId,
          categoryId: p.categoryId,
          category: p.category,
        }))}
        initialCategories={categories}
        accounts={accounts}
        initialUnitConversions={channelSettings.unitConversions ?? {}}
        initialRecipes={channelSettings.recipes ?? {}}
        stockAvgCosts={stockAvgCosts}
        latestPurchaseCosts={latestPurchaseCosts}
      />
    </AppShell>
  );
}
