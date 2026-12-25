import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createBalancedJournal, getNextDocNumber } from "@/lib/accounting";
import {
  computePaymentTotals,
  salesPaymentJournalLines,
  validatePaymentInput,
} from "@/lib/payment-core";
import {
  deletePaymentAttachment,
  parsePaymentRequest,
  storePaymentExtras,
  uploadPaymentAttachment,
  validateAttachment,
} from "@/lib/payment-extras";

// Sama seperti guard di route [id] Penjualan: kasir hanya boleh membayar
// faktur yang ia buat sendiri; owner boleh semua. Faktur lama
// (createdById NULL) pemiliknya tidak tercatat sehingga tetap bisa dibayar.
async function assertOwnSalesInvoice(
  session: { companyId: string; userId: string; roleName: string },
  invoice: { createdById: string | null },
): Promise<NextResponse | null> {
  if (!invoice.createdById || invoice.createdById === session.userId) return null;
  // Role sudah dibaca sekali di getSession (P1-5): tanpa query ulang.
  if (session.roleName === "Owner") return null;
  return NextResponse.json({ error: "Faktur penjualan ini dibuat oleh kasir lain." }, { status: 403 });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  try {
    const input = await parsePaymentRequest(req);
    const { cashAccountId, paymentDate, amount, method } = input;

    if (!cashAccountId || !paymentDate || !amount || Number(amount) <= 0) {
      return NextResponse.json({ error: "Akun kas, tanggal, dan jumlah pembayaran wajib diisi." }, { status: 400 });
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

    const invoice = await prisma.salesInvoice.findFirst({
      where: { id, companyId: session.companyId },
    });
    if (!invoice) return NextResponse.json({ error: "Tagihan tidak ditemukan." }, { status: 404 });
    const forbidden = await assertOwnSalesInvoice(session, invoice);
    if (forbidden) return forbidden;
    if (invoice.status === "PAID" || invoice.status === "VOID") {
      return NextResponse.json({ error: "Tagihan sudah lunas atau dibatalkan." }, { status: 400 });
    }

    const totals = computePaymentTotals(amount, input.deductionAmount, Number(invoice.balanceDue));
    const payAmount = totals.allocated;
    const arMapping = await prisma.accountMapping.findUnique({
      where: { companyId_mappingKey: { companyId: session.companyId, mappingKey: "default_ar" } },
    });
    if (!arMapping) return NextResponse.json({ error: "Mapping akun Piutang belum diatur." }, { status: 400 });

    // Attachment naik dulu; gagal simpan sesudahnya = berkas dibersihkan.
    const uploaded = input.attachment
      ? await uploadPaymentAttachment(session.companyId, input.attachment)
      : null;
    let payment;
    let newStatus: string;
    try {
      const paymentNo = await getNextDocNumber(session.companyId, "PAY");
      const journal = await createBalancedJournal({
        companyId: session.companyId,
        transDate: new Date(paymentDate),
        memo: `Pembayaran Piutang ${invoice.invoiceNo}`,
        sourceType: "PAYMENT",
        lines: salesPaymentJournalLines({
          cashAccountId,
          arAccountId: arMapping.accountId,
          deductionAccountId: input.deductionAccountId || null,
          contactId: invoice.contactId,
          invoiceNo: invoice.invoiceNo,
          totals,
        }),
      });

      payment = await prisma.payment.create({
        data: {
          companyId: session.companyId,
          paymentNo,
          direction: "IN",
          contactId: invoice.contactId,
          cashAccountId,
          paymentDate: new Date(paymentDate),
          amount: payAmount,
          method: method || "Transfer Bank",
          journalEntryId: journal.id,
          allocations: {
            create: { targetType: "SALES_INVOICE", targetId: id, allocatedAmount: payAmount },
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
      newStatus = newBalance <= 0.01 ? "PAID" : "PARTIAL";

      await prisma.salesInvoice.update({
        where: { id },
        data: { paidAmount: newPaid, balanceDue: Math.max(newBalance, 0), status: newStatus },
      });
    } catch (error) {
      if (uploaded) await deletePaymentAttachment(uploaded.key);
      throw error;
    }

    return NextResponse.json({ payment, newStatus }, { status: 201 });
  } catch (err: unknown) {
    console.error("Sales payment error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal mencatat pembayaran." },
      { status: 400 }
    );
  }
}
