import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getCashBankAccountsWithBalance } from "@/lib/accounting";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { PosClient } from "@/components/PosClient";
import { parseEmployeeSalesChannels } from "@/lib/permissions";
import { CHANNEL_IDS } from "@/lib/channel-settings";

export default async function KasirPage() {
  const { session, company, isOwner, permissions } = await requirePageSession("pos");
  const allowedSalesChannels = isOwner ? [...CHANNEL_IDS] : parseEmployeeSalesChannels(permissions);

  const [products, categories, channelSettings, cashAccounts] = await Promise.all([
    prisma.product.findMany({
      where: { companyId: company.id, isSold: true },
      include: { category: true },
      orderBy: { name: "asc" },
    }),
    prisma.productCategory.findMany({
      where: { companyId: company.id },
      orderBy: { name: "asc" },
    }),
    getChannelSettings(company.id),
    getCashBankAccountsWithBalance(company.id),
  ]);

  return (
    <PosClient
      company={{ id: company.id, name: company.name, address: company.address, phone: company.phone }}
      products={products.map((p) => ({
        id: p.id,
        imageKey: p.imageKey,
        sku: p.sku,
        name: p.name,
        unit: p.unit,
        sellPrice: Number(p.sellPrice),
        buyPrice: Number(p.buyPrice),
        categoryId: p.categoryId,
        categoryName: p.category?.name || "Lainnya",
      }))}
      categories={categories.map((c) => ({ id: c.id, name: c.name }))}
      cashAccounts={cashAccounts}
      initialChannelSettings={channelSettings}
      allowedSalesChannels={allowedSalesChannels}
      isOwner={isOwner}
      employeePermissions={permissions}
      cashierId={session.userId}
    />
  );
}
