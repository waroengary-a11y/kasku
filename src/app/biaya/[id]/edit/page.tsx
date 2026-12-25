import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { ExpenseFormClient } from "@/components/ExpenseFormClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getDocumentExtras, getDocumentTags } from "@/lib/document-extras";
import { getCashBankAccountsWithBalance } from "@/lib/accounting";
import { prisma } from "@/lib/prisma";
import { getDocumentMeta, getMetaFormOptions } from "@/lib/document-meta";
import { getOwnOpenShiftCashAccount } from "@/lib/pos-shift";


export default async function EditExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const { session, company, isOwner } = await requirePageSession("expenses");
  const { id } = await params;

  const [expense, contacts, expenseAccounts, cashAccounts] = await Promise.all([
    prisma.expense.findFirst({
      where: { id, companyId: company.id },
      include: { items: true },
    }),
    prisma.contact.findMany({
      where: { companyId: company.id },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.account.findMany({
      where: { companyId: company.id, category: { in: ["expense", "cogs"] } },
      select: { id: true, code: true, name: true },
      orderBy: { code: "asc" },
    }),
    getCashBankAccountsWithBalance(company.id),
  ]);

  if (!expense) notFound();

  const shiftCashAccount = isOwner
    ? null
    : await getOwnOpenShiftCashAccount(company.id, session.userId);

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <ExpenseFormClient
        mode="edit"
        expenseId={expense.id}
        initialNo={expense.expenseNo}
        initialReference={(await getDocumentExtras("Expense", expense.id)).reference || ""}
        initialTag={(await getDocumentExtras("Expense", expense.id)).tag || ""}
        documentTags={await getDocumentTags("Expense", company.id)}
        metaOptions={await getMetaFormOptions(company.id)}
        initialMeta={await getDocumentMeta(company.id, "EXPENSE", expense.id)}
        initialContactId={expense.contactId || ""}
        initialTransDate={expense.transDate.toISOString().slice(0, 10)}
        initialDueDate={
          expense.dueDate
            ? expense.dueDate.toISOString().slice(0, 10)
            : expense.transDate.toISOString().slice(0, 10)
        }
        initialItems={expense.items.map((it) => ({
          accountId: it.accountId,
          description: it.description,
          amount: String(Number(it.amount)),
        }))}
        contacts={contacts}
        expenseAccounts={expenseAccounts}
        cashAccounts={cashAccounts}
        isOwner={isOwner}
        shiftCashAccount={shiftCashAccount}
      />
    </AppShell>
  );
}
