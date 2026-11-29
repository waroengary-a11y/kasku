import { AppShell } from "@/components/AppShell";
import { PurchasesClient } from "@/components/PurchasesClient";
import { requirePageSession } from "@/lib/require-page-session";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";


export default async function PurchasesPage() {
  const { session, company, isOwner } = await requirePageSession();
  const today = new Date();
  const due = new Date(today);
  due.setDate(due.getDate() + 30);

  const [invoices, contacts, products, seq, terms, taxes, channelSettings] = await Promise.all([
    prisma.purchaseInvoice.findMany({
      where: { companyId: company.id },
      include: { contact: { select: { id: true, name: true } }, _count: { select: { items: true } } },
      orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
    }),
    prisma.contact.findMany({
      where: { companyId: company.id, type: { contains: "vendor" } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.product.findMany({
      where: { companyId: company.id, isPurchased: true },
      select: { id: true, name: true, sku: true, unit: true, buyPrice: true },
      orderBy: { name: "asc" },
    }),
    prisma.numberSequence.findUnique({
      where: { companyId_docType: { companyId: company.id, docType: "BILL" } },
    }),
    prisma.paymentTerm.findMany({ where: { companyId: company.id }, orderBy: { days: "asc" } }),
    prisma.tax.findMany({ where: { companyId: company.id }, orderBy: { rate: "asc" } }),
    getChannelSettings(company.id),
  ]);

  const previewNo = seq ? `${seq.prefix}${String(seq.nextNumber).padStart(seq.padding, "0")}` : "BILL-0001";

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
        contacts={contacts}
        products={products.map((p) => ({ ...p, buyPrice: Number(p.buyPrice) }))}
        initialTransDate={today.toISOString().slice(0, 10)}
        initialDueDate={due.toISOString().slice(0, 10)}
        initialNo={previewNo}
        terms={terms}
        taxes={taxes.map((tax) => ({ id: tax.id, name: tax.name, rate: Number(tax.rate) }))}
        unitConversions={channelSettings.unitConversions ?? {}}
      />
    </AppShell>
  );
}
