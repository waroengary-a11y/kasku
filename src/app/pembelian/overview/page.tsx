import { AppShell } from "@/components/AppShell";
import { OverviewClient } from "@/components/OverviewClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getOverview } from "@/lib/overview";

export default async function PurchasesOverviewPage() {
  const { session, company, isOwner } = await requirePageSession("purchases");
  const data = await getOverview(company.id, "purchases");
  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <OverviewClient data={data} />
    </AppShell>
  );
}
