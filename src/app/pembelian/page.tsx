import { AppShell } from "@/components/AppShell";
import { PurchasesClient } from "@/components/PurchasesClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getDocumentExtrasMap } from "@/lib/document-extras";
import { prisma } from "@/lib/prisma";


export default async function PurchasesPage() {
  const { session, company, isOwner } = await requirePageSession("purchases");

  const invoices = await prisma.purchaseInvoice.findMany({
    where: { companyId: company.id },
    include: { contact: { select: { id: true, name: true } } },
    orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
    take: 100,
  });
  const itemCounts = invoices.length
    ? await prisma.purchaseInvoiceItem.groupBy({
        by: ["purchaseInvoiceId"],
        where: { purchaseInvoiceId: { in: invoices.map((i: { id: string }) => i.id) } },
        _count: { _all: true },
      })
    : [];
  const itemCountById = new Map(
    itemCounts.map((r: { purchaseInvoiceId: string; _count: { _all: number } }) => [r.purchaseInvoiceId, r._count._all])
  );

  const docExtras = await getDocumentExtrasMap("PurchaseInvoice", invoices.map((i: { id: string }) => i.id));

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <PurchasesClient
        invoices={invoices.map((inv) => ({
          id: inv.id,
          billNo: inv.billNo,
          reference: docExtras.get(inv.id)?.reference ?? null,
          tag: docExtras.get(inv.id)?.tag ?? null,
          transDate: inv.transDate.toISOString(),
          dueDate: inv.dueDate.toISOString(),
          status: inv.status,
          grandTotal: Number(inv.grandTotal),
          balanceDue: Number(inv.balanceDue),
          contact: inv.contact,
          itemCount: itemCountById.get(inv.id) ?? 0,
        }))}
      />
    </AppShell>
  );
}
