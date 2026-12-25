import { AppShell } from "@/components/AppShell";
import { SalesClient } from "@/components/SalesClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getDocumentExtrasMap } from "@/lib/document-extras";
import { prisma } from "@/lib/prisma";
import { getSalesGroups, normalizeSalesGroupDate } from "@/lib/sales-groups";


export default async function SalesPage() {
  const { session, company, isOwner } = await requirePageSession("sales");

  const salesGroups = await getSalesGroups(company.id, normalizeSalesGroupDate(null));
  const invoices = await prisma.salesInvoice.findMany({
    where: { companyId: company.id },
    include: { contact: { select: { id: true, name: true } } },
    orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
    take: 100,
  });
  const itemCounts = invoices.length
    ? await prisma.salesInvoiceItem.groupBy({
        by: ["salesInvoiceId"],
        where: { salesInvoiceId: { in: invoices.map((i: { id: string }) => i.id) } },
        _count: { _all: true },
      })
    : [];
  const itemCountById = new Map(
    itemCounts.map((r: { salesInvoiceId: string; _count: { _all: number } }) => [r.salesInvoiceId, r._count._all])
  );

  const docExtras = await getDocumentExtrasMap("SalesInvoice", invoices.map((i: { id: string }) => i.id));

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <SalesClient
        initialSalesGroups={salesGroups}
        invoices={invoices.map((invoice) => ({
          id: invoice.id,
          invoiceNo: invoice.invoiceNo,
          reference: docExtras.get(invoice.id)?.reference ?? null,
          tag: docExtras.get(invoice.id)?.tag ?? null,
          transDate: invoice.transDate.toISOString(),
          dueDate: invoice.dueDate.toISOString(),
          status: invoice.status,
          grandTotal: Number(invoice.grandTotal),
          balanceDue: Number(invoice.balanceDue),
          contact: invoice.contact,
          itemCount: itemCountById.get(invoice.id) ?? 0,
        }))}
      />
    </AppShell>
  );
}
