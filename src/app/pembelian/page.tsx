import { AppShell } from "@/components/AppShell";
import { PurchasesClient } from "@/components/PurchasesClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";


export default async function PurchasesPage() {
  const { session, company, isOwner } = await requirePageSession("purchases");

  const invoices = await prisma.purchaseInvoice.findMany({
    where: { companyId: company.id },
    include: { contact: { select: { id: true, name: true } }, _count: { select: { items: true } } },
    orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
  });

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <PurchasesClient
        invoices={invoices.map((inv) => ({
          id: inv.id,
          billNo: inv.billNo,
          transDate: inv.transDate.toISOString(),
          dueDate: inv.dueDate.toISOString(),
          status: inv.status,
          grandTotal: Number(inv.grandTotal),
          balanceDue: Number(inv.balanceDue),
          contact: inv.contact,
          itemCount: inv._count.items,
        }))}
      />
    </AppShell>
  );
}
