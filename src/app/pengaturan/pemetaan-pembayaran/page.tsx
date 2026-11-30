import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { PaymentMappingClient } from "@/components/PaymentMappingClient";

export default async function PemetaanPembayaranPage() {
  const { company } = await requirePageSession("paymentMapping");
  const [accounts, settings] = await Promise.all([
    prisma.account.findMany({
      where: { companyId: company.id, isCashBank: true },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true },
    }),
    getChannelSettings(company.id),
  ]);

  return (
    <PaymentMappingClient
      accounts={accounts}
      initialMappings={settings.paymentAccountMappings ?? {}}
    />
  );
}
