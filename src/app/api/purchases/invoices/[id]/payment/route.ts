import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createBalancedJournal, getNextDocNumber } from "@/lib/accounting";
import {
  computePaymentTotals,
  purchasePaymentJournalLines,
  validatePaymentInput,
} from "@/lib/payment-core";
import {
  deletePaymentAttachment,
  parsePaymentRequest,
  storePaymentExtras,
  uploadPaymentAttachment,
  validateAttachment,
} from "@/lib/payment-extras";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  try {
    const input = await parsePaymentRequest(req);
    const { cashAccountId, paymentDate, amount, method } = input;
    if (!cashAccountId || !paymentDate || !amount || Number(amount) <= 0) {
      return NextResponse.json({ error: "Akun kas, tanggal, dan jumlah wajib diisi." }, { status: 400 });
    }
    const invalid = validatePaymentInput({
      amount,
      deduction: input.deductionAmount,
      deductionAccountId: input.deductionAccountId,
    });
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
    if (input.attachment) {
      const attachmentError = validateAttachment(input.attachment);
      if (attachmentError) {
        return NextResponse.json({ error: attachmentError }, { status: 400 });
      }
    }

    const invoice = await prisma.purchaseInvoice.findFirst({ where: { id, companyId: session.companyId } });
    if (!invoice) return NextResponse.json({ error: "Tagihan tidak ditemukan." }, { status: 404 });
    if (invoice.status === "PAID" || invoice.status === "VOID") {
      return NextResponse.json({ error: "Tagihan sudah lunas atau dibatalkan." }, { status: 400 });
    }

    const totals = computePaymentTotals(amount, input.deductionAmount, Number(invoice.balanceDue));
    const payAmount = totals.allocated;
    const apMapping = await prisma.accountMapping.findUnique({
      where: { companyId_mappingKey: { companyId: session.companyId, mappingKey: "default_ap" } },
    });
    if (!apMapping) return NextResponse.json({ error: "Mapping akun Utang belum diatur." }, { status: 400 });

    const uploaded = input.attachment
      ? await uploadPaymentAttachment(session.companyId, input.attachment)
      : null;
    let payment;
    try {
      const paymentNo = await getNextDocNumber(session.companyId, "PAY");
      const journal = await createBalancedJournal({
        companyId: session.companyId,
        transDate: new Date(paymentDate),
        memo: `Pembayaran Utang ${invoice.billNo}`,
        sourceType: "PAYMENT",
        lines: purchasePaymentJournalLines({
          cashAccountId,
          apAccountId: apMapping.accountId,
          deductionAccountId: input.deductionAccountId || null,
          contactId: invoice.contactId,
          billNo: invoice.billNo,
          totals,
        }),
      });

      payment = await prisma.payment.create({
        data: {
          companyId: session.companyId,
          paymentNo,
          direction: "OUT",
          contactId: invoice.contactId,
          cashAccountId,
          paymentDate: new Date(paymentDate),
          amount: payAmount,
          method: method || "Transfer Bank",
          journalEntryId: journal.id,
          allocations: {
            create: { targetType: "PURCHASE_INVOICE", targetId: id, allocatedAmount: payAmount },
          },
        },
      });
      await storePaymentExtras(payment.id, {
        reference: input.reference || null,
        tag: input.tag || null,
        deductionAmount: totals.deduction,
        deductionAccountId: totals.deduction > 0 ? input.deductionAccountId : null,
        attachmentKey: uploaded?.key ?? null,
        attachmentName: uploaded?.name ?? null,
      });

      const newPaid = Number(invoice.paidAmount) + payAmount;
      const newBalance = Number(invoice.grandTotal) - newPaid;
      await prisma.purchaseInvoice.update({
        where: { id },
        data: { paidAmount: newPaid, balanceDue: Math.max(newBalance, 0), status: newBalance <= 0.01 ? "PAID" : "PARTIAL" },
      });
    } catch (error) {
      if (uploaded) await deletePaymentAttachment(uploaded.key);
      throw error;
    }

    return NextResponse.json({ payment }, { status: 201 });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Gagal membayar." }, { status: 400 });
  }
}
