import { AppShell } from "@/components/AppShell";
import { DocumentFlowClient } from "@/components/DocumentFlowClient";
import { requirePageSession } from "@/lib/require-page-session";
import { listFlowDocs } from "@/lib/document-flow";

export default async function PengirimanPage() {
  const { session, company, isOwner } = await requirePageSession("sales");
  const docs = await listFlowDocs(company.id, "pengiriman");
  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <DocumentFlowClient kind="pengiriman" docs={docs} />
    </AppShell>
  );
}
