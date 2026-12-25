import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { DocumentFlowFormClient } from "@/components/DocumentFlowFormClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getFlowDoc, getFlowFormOptions } from "@/lib/document-flow";

export default async function PenawaranEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, company, isOwner } = await requirePageSession("sales");
  const { id } = await params;
  const [doc, options] = await Promise.all([
    getFlowDoc(company.id, "penawaran", id),
    getFlowFormOptions(company.id, "penawaran"),
  ]);
  if (!doc) notFound();
  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <DocumentFlowFormClient
        kind="penawaran"
        mode="edit"
        doc={doc}
        options={options}
        initialTransDate={doc.transDate.slice(0, 10)}
      />
    </AppShell>
  );
}
