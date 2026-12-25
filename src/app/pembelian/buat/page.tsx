import { AppShell } from "@/components/AppShell";
import { BillFormClient } from "@/components/BillFormClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getDocumentTags } from "@/lib/document-extras";
import { prisma } from "@/lib/prisma";
import { getDocumentMeta, getMetaFormOptions } from "@/lib/document-meta";
import { getOwnOpenShiftCashAccount } from "@/lib/pos-shift";
import { getChannelSettings } from "@/lib/channel-settings-server";

export default async function NewPurchaseBillPage() {
  const { session, company, isOwner } = await requirePageSession("purchases");
  const today = new Date();
  const due = new Date(today);
  due.setDate(due.getDate() + 30);

  const [seq, contacts, products, terms, taxes, channelSettings] = await Promise.all([
    prisma.numberSequence.findUnique({
      where: { companyId_docType: { companyId: company.id, docType: "BILL" } },
    }),
    prisma.contact.findMany({
      where: { companyId: company.id, type: { contains: "vendor" } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.product.findMany({
      where: { companyId: company.id, isPurchased: true },
      select: { id: true, sku: true, name: true, unit: true, buyPrice: true },
      orderBy: { name: "asc" },
    }),
    prisma.paymentTerm.findMany({ where: { companyId: company.id }, orderBy: { days: "asc" } }),
    prisma.tax.findMany({ where: { companyId: company.id }, orderBy: { rate: "asc" } }),
    getChannelSettings(company.id),
  ]);

  const previewNo = seq
    ? `${seq.prefix}${String(seq.nextNumber).padStart(seq.padding, "0")}`
    : "BILL-0001";

  const shiftCashAccount = isOwner
    ? null
    : await getOwnOpenShiftCashAccount(company.id, session.userId);

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <BillFormClient
        key={`create-${previewNo}`}
        mode="create"
        initialNo={previewNo}
        documentTags={await getDocumentTags("PurchaseInvoice", company.id)}
        metaOptions={await getMetaFormOptions(company.id)}
        initialContactId=""
        initialTransDate={today.toISOString().slice(0, 10)}
        initialDueDate={due.toISOString().slice(0, 10)}
        contacts={contacts}
        products={products.map((p) => ({ ...p, buyPrice: Number(p.buyPrice) }))}
        terms={terms}
        taxes={taxes.map((t) => ({ id: t.id, name: t.name, rate: Number(t.rate) }))}
        unitConversions={channelSettings.unitConversions ?? {}}
        isOwner={isOwner}
        shiftCashAccount={shiftCashAccount}
      />
    </AppShell>
  );
}
