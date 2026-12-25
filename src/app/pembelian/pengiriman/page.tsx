import { AppShell } from "@/components/AppShell";
import { DocumentFlowClient } from "@/components/DocumentFlowClient";
import { requirePageSession } from "@/lib/require-page-session";
import { listFlowDocs } from "@/lib/document-flow";

export default async function PengirimanPembelianPage() {
  const { session, company, isOwner } = await requirePageSession("purchases");
  const docs = await listFlowDocs(company.id, "pengiriman-pembelian");
  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <DocumentFlowClient kind="pengiriman-pembelian" docs={docs} />
    </AppShell>
  );
}
