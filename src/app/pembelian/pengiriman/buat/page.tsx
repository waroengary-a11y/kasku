import { AppShell } from "@/components/AppShell";
import { DocumentFlowFormClient } from "@/components/DocumentFlowFormClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getFlowFormOptions } from "@/lib/document-flow";

export default async function PengirimanPembelianBuatPage() {
  const { session, company, isOwner } = await requirePageSession("purchases");
  const options = await getFlowFormOptions(company.id, "pengiriman-pembelian");
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <DocumentFlowFormClient
        key={`create-${options.initialNo}`}
        kind="pengiriman-pembelian"
        mode="create"
        options={options}
        initialTransDate={today}
      />
    </AppShell>
  );
}
