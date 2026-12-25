import { AppShell } from "@/components/AppShell";
import { ExpensesClient } from "@/components/ExpensesClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getDocumentExtrasMap } from "@/lib/document-extras";
import { prisma } from "@/lib/prisma";


export default async function ExpensesPage() {
  const { session, company, isOwner } = await requirePageSession("expenses");

  const expenses = await prisma.expense.findMany({
    where: { companyId: company.id },
    include: { contact: { select: { id: true, name: true } } },
    orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
    take: 100,
  });

  const docExtras = await getDocumentExtrasMap("Expense", expenses.map((e: { id: string }) => e.id));

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <ExpensesClient
        expenses={expenses.map((e) => ({
          id: e.id,
          expenseNo: e.expenseNo,
          reference: docExtras.get(e.id)?.reference ?? null,
          tag: docExtras.get(e.id)?.tag ?? null,
          transDate: e.transDate.toISOString(),
          dueDate: e.dueDate ? e.dueDate.toISOString() : null,
          status: e.status,
          grandTotal: Number(e.grandTotal),
          paidAmount: Number(e.paidAmount),
          contact: e.contact,
        }))}
      />
    </AppShell>
  );
}
