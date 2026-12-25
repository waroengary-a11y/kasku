import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { BillFormClient } from "@/components/BillFormClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getDocumentExtras, getDocumentTags } from "@/lib/document-extras";
import { prisma } from "@/lib/prisma";
import { getDocumentMeta, getMetaFormOptions } from "@/lib/document-meta";
import { getOwnOpenShiftCashAccount } from "@/lib/pos-shift";
import { getChannelSettings } from "@/lib/channel-settings-server";

export default async function EditPurchaseBillPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, company, isOwner } = await requirePageSession("purchases");
  const { id } = await params;

  const [bill, contacts, products, terms, taxes, channelSettings] = await Promise.all([
    prisma.purchaseInvoice.findFirst({
      where: { id, companyId: company.id },
      include: { items: true },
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

  if (!bill) notFound();

  const subtotal = Number(bill.subtotal);
  const taxTotal = Number(bill.taxTotal);
  const grandTotal = Number(bill.grandTotal);
  const computedDiscount = Math.max(0, subtotal + taxTotal - grandTotal);

  const shiftCashAccount = isOwner
    ? null
    : await getOwnOpenShiftCashAccount(company.id, session.userId);

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <BillFormClient
        mode="edit"
        billId={bill.id}
        initialNo={bill.billNo}
        initialReference={(await getDocumentExtras("PurchaseInvoice", bill.id)).reference || ""}
        initialTag={(await getDocumentExtras("PurchaseInvoice", bill.id)).tag || ""}
        documentTags={await getDocumentTags("PurchaseInvoice", company.id)}
        metaOptions={await getMetaFormOptions(company.id)}
        initialMeta={await getDocumentMeta(company.id, "PURCHASE_INVOICE", bill.id)}
        initialContactId={bill.contactId}
        initialTransDate={bill.transDate.toISOString().slice(0, 10)}
        initialDueDate={bill.dueDate.toISOString().slice(0, 10)}
        initialItems={bill.items.map((it) => {
          const product = products.find((p) => p.id === it.productId);
          const conversion = it.productId ? channelSettings.unitConversions?.[it.productId] : undefined;
          return {
            productId: it.productId || "",
            description: it.description,
            qty: String(Number(it.qty)),
            unit: conversion?.purchaseUnit || product?.unit || "pcs",
            unitCost: String(Number(it.unitCost)),
            taxRate: String(Number(it.taxRate)),
          };
        })}
        initialExtras={{
          extraDiscountType: "rp",
          extraDiscountValue: String(computedDiscount),
          shippingFee: "0",
          transactionFee: "0",
          withholdings: [],
          downPayment: String(Number(bill.paidAmount) || 0),
        }}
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
