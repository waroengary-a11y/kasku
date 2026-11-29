import { AppShell } from "@/components/AppShell";
import { ExpensesClient } from "@/components/ExpensesClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getCashBankAccountsWithBalance } from "@/lib/accounting";
import { prisma } from "@/lib/prisma";


export default async function ExpensesPage() {
  const { session, company, isOwner } = await requirePageSession();
  const today = new Date().toISOString().slice(0, 10);

  const [expenses, contacts, expenseAccounts, cashAccounts, seq] = await Promise.all([
    prisma.expense.findMany({
      where: { companyId: company.id },
      include: { contact: { select: { id: true, name: true } } },
      orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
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
    prisma.numberSequence.findUnique({
      where: { companyId_docType: { companyId: company.id, docType: "EXP" } },
    }),
  ]);

  const previewNo = seq ? `${seq.prefix}${String(seq.nextNumber).padStart(seq.padding, "0")}` : "EXP-0001";
  const dueDate = new Date(`${today}T00:00:00`);
  dueDate.setDate(dueDate.getDate() + 30);

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <ExpensesClient
        expenses={expenses.map((e) => ({
          id: e.id,
          expenseNo: e.expenseNo,
          transDate: e.transDate.toISOString(),
          status: e.status,
          grandTotal: Number(e.grandTotal),
          paidAmount: Number(e.paidAmount),
          contact: e.contact,
        }))}
        contacts={contacts}
        expenseAccounts={expenseAccounts}
        cashAccounts={cashAccounts}
        initialDate={today}
        initialNo={previewNo}
        initialDueDate={dueDate.toISOString().slice(0, 10)}
      />
    </AppShell>
  );
}
