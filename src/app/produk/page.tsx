import { AppShell } from "@/components/AppShell";
import { ProductsClient } from "@/components/ProductsClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { getCatalogCosts } from "@/lib/stock-cost";
import { hasPagePermission } from "@/lib/permissions";

export default async function ProductsPage() {
  const { session, company, isOwner, permissions } = await requirePageSession("products");

  const [products, categories, accounts, channelSettings, costs] = await Promise.all([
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
    getCatalogCosts(company.id),
  ]);

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo}>
      <ProductsClient
        {...costs}
        canEditRecipes={isOwner || hasPagePermission(permissions, "recipes")}
        canEditConversions={isOwner || hasPagePermission(permissions, "conversions")}
        canEditMinimum={isOwner || hasPagePermission(permissions, "inventory")}
        initialMinStocks={channelSettings.minStocks ?? {}}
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
        initialUpPrices={channelSettings.upPrices ?? {}}
      />
    </AppShell>
  );
}
