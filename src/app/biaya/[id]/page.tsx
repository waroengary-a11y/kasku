import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { ExpenseDetailClient } from "@/components/ExpenseDetailClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getCashBankAccountsWithBalance } from "@/lib/accounting";
import { prisma } from "@/lib/prisma";
import { getDocumentExtras } from "@/lib/document-extras";
import { getDocumentMeta } from "@/lib/document-meta";
import { getDetailPantau } from "@/lib/detail-extras";
import { getPaymentExtrasMap } from "@/lib/payment-extras";
import { getOwnOpenShiftCashAccount } from "@/lib/pos-shift";


export default async function ExpenseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, company, isOwner } = await requirePageSession("expenses");
  const { id } = await params;

  const [expense, allocations, cashAccounts, accounts] = await Promise.all([
    prisma.expense.findFirst({
      where: { id, companyId: company.id },
      include: { contact: { select: { id: true, name: true, email: true, phone: true } }, items: true },
    }),
    prisma.paymentAllocation.findMany({
      where: { targetType: "EXPENSE", targetId: id },
      include: { payment: true },
      orderBy: { payment: { paymentDate: "desc" } },
    }),
    getCashBankAccountsWithBalance(company.id),
    prisma.account.findMany({ where: { companyId: company.id }, select: { id: true, code: true, name: true } }),
  ]);

  if (!expense) notFound();

  const accMap = new Map(accounts.map((a) => [a.id, `${a.code} — ${a.name}`]));
  const paymentExtras = await getPaymentExtrasMap(allocations.map((a) => a.payment.id));

  const shiftCashAccount = isOwner
    ? null
    : await getOwnOpenShiftCashAccount(company.id, session.userId);

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <ExpenseDetailClient
        meta={await getDocumentMeta(company.id, "EXPENSE", expense.id)}
        expense={{
          id: expense.id,
          expenseNo: expense.expenseNo,
          reference: (await getDocumentExtras("Expense", expense.id)).reference,
          tag: (await getDocumentExtras("Expense", expense.id)).tag,
          transDate: expense.transDate.toISOString(),
          dueDate: expense.dueDate ? expense.dueDate.toISOString() : null,
          status: expense.status,
          grandTotal: Number(expense.grandTotal),
          paidAmount: Number(expense.paidAmount),
          contact: expense.contact,
          items: expense.items.map((it) => ({
            id: it.id,
            accountName: accMap.get(it.accountId) || "Akun Biaya",
            description: it.description,
            amount: Number(it.amount),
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
        isOwner={isOwner}
        shiftCashAccount={shiftCashAccount}
        pantau={await getDetailPantau(company.id, "biaya", expense.id)}
      />
    </AppShell>
  );
}
