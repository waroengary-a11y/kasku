import { AppShell } from "@/components/AppShell";
import { ExpenseFormClient } from "@/components/ExpenseFormClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getCashBankAccountsWithBalance } from "@/lib/accounting";
import { prisma } from "@/lib/prisma";


export default async function NewExpensePage() {
  const { session, company, isOwner } = await requirePageSession("expenses");
  const today = new Date();
  const due = new Date(today);
  due.setDate(due.getDate() + 30);

  const [seq, contacts, expenseAccounts, cashAccounts] = await Promise.all([
    prisma.numberSequence.findUnique({
      where: { companyId_docType: { companyId: company.id, docType: "EXP" } },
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

  const previewNo = seq
    ? `${seq.prefix}${String(seq.nextNumber).padStart(seq.padding, "0")}`
    : "EXP-0001";

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <ExpenseFormClient
        mode="create"
        initialNo={previewNo}
        initialContactId=""
        initialTransDate={today.toISOString().slice(0, 10)}
        initialDueDate={due.toISOString().slice(0, 10)}
        contacts={contacts}
        expenseAccounts={expenseAccounts}
        cashAccounts={cashAccounts}
      />
    </AppShell>
  );
}
