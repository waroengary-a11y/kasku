import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { InvoiceDetailClient } from "@/components/InvoiceDetailClient";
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


export default async function SalesInvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, company, isOwner } = await requirePageSession("sales");
  const { id } = await params;

  const [invoice, allocations, cashAccounts] = await Promise.all([
    prisma.salesInvoice.findFirst({
      where: { id, companyId: company.id },
      include: {
        contact: true,
        items: { include: { product: { select: { sku: true, name: true, unit: true } } } },
      },
    }),
    prisma.paymentAllocation.findMany({
      where: { targetType: "SALES_INVOICE", targetId: id },
      include: { payment: true },
      orderBy: { payment: { paymentDate: "desc" } },
    }),
    getCashBankAccountsWithBalance(company.id),
  ]);

  if (!invoice) notFound();

  const [paymentExtras, nextPaymentNo, deductionAccounts, paymentTags] =
    await Promise.all([
      getPaymentExtrasMap(allocations.map((a: { payment: { id: string } }) => a.payment.id)),
      previewNextPaymentNo(company.id),
      getDeductionAccounts(company.id, "IN"),
      getPaymentTags(company.id),
    ]);

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <InvoiceDetailClient
        meta={await getDocumentMeta(company.id, "SALES_INVOICE", invoice.id)}
        company={{
          name: company.name,
          address: company.address,
          phone: company.phone,
          email: company.email,
        }}
        invoice={{
          id: invoice.id,
          invoiceNo: invoice.invoiceNo,
          reference: (await getDocumentExtras("SalesInvoice", invoice.id)).reference,
          tag: (await getDocumentExtras("SalesInvoice", invoice.id)).tag,
          transDate: invoice.transDate.toISOString(),
          dueDate: invoice.dueDate.toISOString(),
          status: invoice.status,
          subtotal: Number(invoice.subtotal),
          taxTotal: Number(invoice.taxTotal),
          grandTotal: Number(invoice.grandTotal),
          paidAmount: Number(invoice.paidAmount),
          balanceDue: Number(invoice.balanceDue),
          notes: invoice.notes,
          contact: invoice.contact,
          items: invoice.items.map((it) => ({
            id: it.id,
            description: it.description,
            qty: Number(it.qty),
            unitPrice: Number(it.unitPrice),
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
        pantau={await getDetailPantau(company.id, "penjualan", invoice.id)}
      />
    </AppShell>
  );
}
