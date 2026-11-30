import { AppShell } from "@/components/AppShell";
import { SalesClient } from "@/components/SalesClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";


export default async function SalesPage() {
  const { session, company, isOwner } = await requirePageSession("sales");

  const invoices = await prisma.salesInvoice.findMany({
    where: { companyId: company.id },
    include: { contact: { select: { id: true, name: true } }, _count: { select: { items: true } } },
    orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
  });

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <SalesClient
        invoices={invoices.map((invoice) => ({
          id: invoice.id,
          invoiceNo: invoice.invoiceNo,
          transDate: invoice.transDate.toISOString(),
          dueDate: invoice.dueDate.toISOString(),
          status: invoice.status,
          grandTotal: Number(invoice.grandTotal),
          balanceDue: Number(invoice.balanceDue),
          contact: invoice.contact,
          itemCount: invoice._count.items,
        }))}
      />
    </AppShell>
  );
}
