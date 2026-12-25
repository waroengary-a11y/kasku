import { AppShell } from "@/components/AppShell";
import { DocumentFlowClient } from "@/components/DocumentFlowClient";
import { requirePageSession } from "@/lib/require-page-session";
import { listFlowDocs } from "@/lib/document-flow";

export default async function PemesananPage() {
  const { session, company, isOwner } = await requirePageSession("sales");
  const docs = await listFlowDocs(company.id, "pemesanan");
  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <DocumentFlowClient kind="pemesanan" docs={docs} />
    </AppShell>
  );
}
