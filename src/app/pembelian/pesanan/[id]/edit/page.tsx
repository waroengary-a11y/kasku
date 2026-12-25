import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { DocumentFlowFormClient } from "@/components/DocumentFlowFormClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getFlowDoc, getFlowFormOptions } from "@/lib/document-flow";

export default async function PesananPembelianEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, company, isOwner } = await requirePageSession("purchases");
  const { id } = await params;
  const [doc, options] = await Promise.all([
    getFlowDoc(company.id, "pesanan-pembelian", id),
    getFlowFormOptions(company.id, "pesanan-pembelian"),
  ]);
  if (!doc) notFound();
  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <DocumentFlowFormClient
        kind="pesanan-pembelian"
        mode="edit"
        doc={doc}
        options={options}
        initialTransDate={doc.transDate.slice(0, 10)}
      />
    </AppShell>
  );
}
