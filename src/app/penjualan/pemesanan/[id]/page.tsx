import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { DocumentFlowDetailClient } from "@/components/DocumentFlowDetailClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getFlowDoc } from "@/lib/document-flow";

export default async function PemesananDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, company, isOwner } = await requirePageSession("sales");
  const { id } = await params;
  const doc = await getFlowDoc(company.id, "pemesanan", id);
  if (!doc) notFound();
  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <DocumentFlowDetailClient kind="pemesanan" doc={doc} companyName={company.name} />
    </AppShell>
  );
}
