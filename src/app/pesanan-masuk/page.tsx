import { AppShell } from "@/components/AppShell";
import { PesananMasukClient } from "@/components/PesananMasukClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";

export default async function PesananMasukPage() {
  const { session, company, isOwner } = await requirePageSession("pos");

  // Hanya ID akun kas/bank yang dipakai (cashAccountIds): query
  // ringan id saja urut code — sama persis himpunan+urutan
  // getCashBankAccountsWithBalance, tanpa groupBy journalLine
  // seluruh riwayat POSTED untuk saldo yang tidak ditampilkan.
  const [channelSettings, cashAccounts] = await Promise.all([
    getChannelSettings(company.id),
    prisma.account.findMany({
      where: { companyId: company.id, isCashBank: true },
      select: { id: true },
      orderBy: { code: "asc" },
    }),
  ]);
  const mappings = channelSettings.paymentAccountMappings ?? {};

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <div className="mx-auto w-full max-w-3xl pb-24 lg:pb-6">
        <PesananMasukClient
          isOwner={isOwner}
          cashAccountIds={cashAccounts.map((a: { id: string }) => a.id)}
          tunaiMappingId={mappings.Tunai}
          qrisCashAccountId={mappings.QRIS}
          receiptStore={{
            name: company.name,
            address: company.address,
            phone: company.phone,
          }}
        />
      </div>
    </AppShell>
  );
}
