import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { BillDetailClient } from "@/components/BillDetailClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getCashBankAccountsWithBalance } from "@/lib/accounting";
import { prisma } from "@/lib/prisma";
import { getDocumentExtras } from "@/lib/document-extras";
import { getDocumentMeta } from "@/lib/document-meta";
import { getDetailPantau } from "@/lib/detail-extras";
import {
  getDeductionAccounts,
  getPaymentExtrasMap,
  getPaymentTags,
  previewNextPaymentNo,
} from "@/lib/payment-extras";
import { getOwnOpenShiftCashAccount } from "@/lib/pos-shift";


export default async function PurchaseBillDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, company, isOwner } = await requirePageSession("purchases");
  const { id } = await params;

  const [bill, allocations, cashAccounts] = await Promise.all([
    prisma.purchaseInvoice.findFirst({
      where: { id, companyId: company.id },
      include: {
        contact: true,
        items: { include: { product: { select: { sku: true, name: true, unit: true } } } },
      },
    }),
    prisma.paymentAllocation.findMany({
      where: { targetType: "PURCHASE_INVOICE", targetId: id },
      include: { payment: true },
      orderBy: { payment: { paymentDate: "desc" } },
    }),
    getCashBankAccountsWithBalance(company.id),
  ]);

  if (!bill) notFound();

  const shiftCashAccount = isOwner
    ? null
    : await getOwnOpenShiftCashAccount(company.id, session.userId);

  const [paymentExtras, nextPaymentNo, deductionAccounts, paymentTags] =
    await Promise.all([
      getPaymentExtrasMap(allocations.map((a: { payment: { id: string } }) => a.payment.id)),
      previewNextPaymentNo(company.id),
      getDeductionAccounts(company.id, "OUT"),
      getPaymentTags(company.id),
    ]);

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <BillDetailClient
        meta={await getDocumentMeta(company.id, "PURCHASE_INVOICE", bill.id)}
        company={{
          name: company.name,
          address: company.address,
          phone: company.phone,
          email: company.email,
        }}
        bill={{
          id: bill.id,
          billNo: bill.billNo,
          reference: (await getDocumentExtras("PurchaseInvoice", bill.id)).reference,
          tag: (await getDocumentExtras("PurchaseInvoice", bill.id)).tag,
          transDate: bill.transDate.toISOString(),
          dueDate: bill.dueDate.toISOString(),
          status: bill.status,
          subtotal: Number(bill.subtotal),
          taxTotal: Number(bill.taxTotal),
          grandTotal: Number(bill.grandTotal),
          paidAmount: Number(bill.paidAmount),
          balanceDue: Number(bill.balanceDue),
          contact: bill.contact,
          items: bill.items.map((it) => ({
            id: it.id,
            description: it.description,
            qty: Number(it.qty),
            unitCost: Number(it.unitCost),
            taxRate: Number(it.taxRate),
            lineTotal: Number(it.lineTotal),
            product: it.product,
          })),
        }}
        payments={allocations.map((a) => ({
          id: a.id,
          allocatedAmount: Number(a.allocatedAmount),
          payment: {
            id: a.payment.id,
            paymentNo: a.payment.paymentNo,
            paymentDate: a.payment.paymentDate.toISOString(),
            amount: Number(a.payment.amount),
            method: a.payment.method,
            cashAccountId: a.payment.cashAccountId,
            reference: paymentExtras.get(a.payment.id)?.reference ?? null,
            tag: paymentExtras.get(a.payment.id)?.tag ?? null,
            deductionAmount: paymentExtras.get(a.payment.id)?.deductionAmount ?? 0,
            attachmentName: paymentExtras.get(a.payment.id)?.attachmentName ?? null,
          },
        }))}
        cashAccounts={cashAccounts}
        initialDate={new Date().toISOString().slice(0, 10)}
        nextPaymentNo={nextPaymentNo}
        deductionAccounts={deductionAccounts}
        paymentTags={paymentTags}
        isOwner={isOwner}
        shiftCashAccount={shiftCashAccount}
        pantau={await getDetailPantau(company.id, "pembelian", bill.id)}
      />
    </AppShell>
  );
}
