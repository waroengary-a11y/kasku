import { AppShell } from "@/components/AppShell";
import { InvoiceFormClient } from "@/components/InvoiceFormClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getDocumentTags } from "@/lib/document-extras";
import { prisma } from "@/lib/prisma";
import { getDocumentMeta, getMetaFormOptions } from "@/lib/document-meta";


export default async function NewSalesInvoicePage() {
  const { session, company, isOwner } = await requirePageSession("sales");
  const today = new Date();
  const due = new Date(today);
  due.setDate(due.getDate() + 30);

  const [seq, contacts, products, terms, taxes] = await Promise.all([
    prisma.numberSequence.findUnique({
      where: { companyId_docType: { companyId: company.id, docType: "INV" } },
    }),
    prisma.contact.findMany({
      where: { companyId: company.id, type: { contains: "customer" } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.product.findMany({
      where: { companyId: company.id, isSold: true },
      select: { id: true, sku: true, barcode: true, name: true, unit: true, sellPrice: true },
      orderBy: { name: "asc" },
    }),
    prisma.paymentTerm.findMany({ where: { companyId: company.id }, orderBy: { days: "asc" } }),
    prisma.tax.findMany({ where: { companyId: company.id }, orderBy: { rate: "asc" } }),
  ]);

  const previewNo = seq
    ? `${seq.prefix}${String(seq.nextNumber).padStart(seq.padding, "0")}`
    : "INV-0001";

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <InvoiceFormClient
        key={`create-${previewNo}`}
        mode="create"
        initialNo={previewNo}
        documentTags={await getDocumentTags("SalesInvoice", company.id)}
        metaOptions={await getMetaFormOptions(company.id)}
        initialContactId=""
        initialTransDate={today.toISOString().slice(0, 10)}
        initialDueDate={due.toISOString().slice(0, 10)}
        contacts={contacts}
        products={products.map((p) => ({ ...p, sellPrice: Number(p.sellPrice) }))}
        terms={terms}
        taxes={taxes.map((t) => ({ id: t.id, name: t.name, rate: Number(t.rate) }))}
      />
    </AppShell>
  );
}
