import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getCashBankAccountsWithBalance } from "@/lib/accounting";

// Dashboard owner versi mobile (dipakai Beranda owner di APK).
// Mengembalikan 4 widget yang tampil di tampilan mobile web
// (src/components/DashboardClient.tsx, isMobileView=true):
// cashWidgets (saldo + grafik 6 bulan per akun kas/bank),
// apAging (tagihan yang perlu dibayar), expenseBreakdown
// (biaya bulan ini), profitLossMonthly (laba rugi).
// Perhitungannya MENIRU persis cabang mobile di src/app/page.tsx
// (bukan cabang desktop: tanpa cashflow, tanpa sales, tanpa AR).
//
// KHUSUS owner: kasir tidak boleh melihat angka bisnis ini.
// Tidak butuh migrasi D1 — hanya route baca baru, aktif setelah
// `npm run cf:deploy`.

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agt", "Sep", "Okt", "Nov", "Des"];

function buildAgingBuckets(
  items: Array<{ dueDate: Date; balanceDue: number }>,
  now: Date
) {
  const b = [
    { label: "<1 months", value: 0 },
    { label: "1 months", value: 0 },
    { label: "2 months", value: 0 },
    { label: "3 months", value: 0 },
    { label: "Older", value: 0 },
  ];
  let overdueCount = 0;
  let overdueTotal = 0;
  for (const it of items) {
    const days = Math.floor((now.getTime() - new Date(it.dueDate).getTime()) / (1000 * 60 * 60 * 24));
    if (days > 0) {
      overdueCount += 1;
      overdueTotal += it.balanceDue;
    }
    if (days <= 30) b[0].value += it.balanceDue;
    else if (days <= 60) b[1].value += it.balanceDue;
    else if (days <= 90) b[2].value += it.balanceDue;
    else if (days <= 120) b[3].value += it.balanceDue;
    else b[4].value += it.balanceDue;
  }
  return {
    openCount: items.length,
    openTotal: items.reduce((s, i) => s + i.balanceDue, 0),
    overdueCount,
    overdueTotal,
    buckets: b,
  };
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });

  const membership = await prisma.companyUser.findUnique({
    where: { companyId_userId: { companyId: session.companyId, userId: session.userId } },
    select: { isActive: true, role: { select: { name: true } } },
  });
  if (!membership?.isActive) return NextResponse.json({ error: "Akun tidak aktif." }, { status: 403 });
  if (membership.role.name !== "Owner") {
    return NextResponse.json({ error: "Hanya owner yang bisa melihat dashboard." }, { status: 403 });
  }

  const companyId = session.companyId;
  const now = new Date();

  // Last 6 months windows (sama seperti page.tsx)
  const months: Array<{ year: number; month: number; label: string }> = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ year: d.getFullYear(), month: d.getMonth(), label: MONTH_NAMES[d.getMonth()] });
  }

  const sixMonthStart = new Date(months[0].year, months[0].month, 1);
  const yearStart = new Date(now.getFullYear(), 0, 1);
  const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const journalStart = new Date(
    Math.min(sixMonthStart.getTime(), yearStart.getTime(), prevMonthDate.getTime())
  );

  const [accounts, cashBalances, journalLines, openPurchases, openExpenses] = await Promise.all([
    prisma.account.findMany({
      where: { companyId },
      select: {
        id: true,
        code: true,
        name: true,
        category: true,
        isCashBank: true,
        normalBalance: true,
        subCategory: true,
      },
      orderBy: { code: "asc" },
    }),
    getCashBankAccountsWithBalance(companyId),
    prisma.journalLine.findMany({
      where: {
        journalEntry: {
          companyId,
          status: "POSTED",
          transDate: { gte: journalStart },
        },
      },
      select: {
        accountId: true,
        debit: true,
        credit: true,
        journalEntry: { select: { transDate: true } },
        account: { select: { category: true, isCashBank: true, name: true } },
      },
    }),
    prisma.purchaseInvoice.findMany({
      where: { companyId, status: { in: ["OPEN", "PARTIAL"] } },
      select: { dueDate: true, balanceDue: true, transDate: true },
    }),
    prisma.expense.findMany({
      where: { companyId, status: { not: "PAID" } },
      select: { dueDate: true, transDate: true, grandTotal: true, paidAmount: true },
    }),
  ]);

  const cashAccounts = accounts.filter((a) => a.isCashBank);
  const cashBalanceById = new Map(cashBalances.map((account) => [account.id, Number(account.balance)]));

  // 1. Per-cash-account running balance over 6 months
  const cashWidgets = cashAccounts.map((acc) => {
    const accLines = journalLines.filter((l) => l.accountId === acc.id);
    const totalBalance = cashBalanceById.get(acc.id) ?? 0;
    const series = months.map((m) => {
      const endOfMonth = new Date(m.year, m.month + 1, 0, 23, 59, 59);
      const movementAfterMonth = accLines
        .filter((l) => new Date(l.journalEntry.transDate) > endOfMonth)
        .reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0);
      const val = totalBalance - movementAfterMonth;
      return { label: m.label, value: val };
    });
    return { id: acc.id, code: acc.code, name: acc.name, balance: totalBalance, series };
  });

  // 2. Aging tagihan yang perlu dibayar (PurchaseInvoice + Expense belum lunas)
  const openPayables = [
    ...openPurchases.map((p) => ({
      dueDate: p.dueDate,
      transDate: p.transDate,
      balanceDue: Number(p.balanceDue),
    })),
    ...openExpenses
      .map((e) => ({
        dueDate: e.dueDate ?? e.transDate,
        transDate: e.transDate,
        balanceDue: Math.max(0, Number(e.grandTotal) - Number(e.paidAmount)),
      }))
      .filter((e) => e.balanceDue > 0),
  ];
  const apAging = buildAgingBuckets(openPayables, now);

  // 3. Biaya bulan ini per akun (donut)
  const thisMonthExpenses = new Map<string, number>();
  for (const l of journalLines) {
    if (l.account.category !== "expense") continue;
    const d = new Date(l.journalEntry.transDate);
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) {
      const val = Number(l.debit) - Number(l.credit);
      if (val > 0) thisMonthExpenses.set(l.account.name, (thisMonthExpenses.get(l.account.name) || 0) + val);
    }
  }
  const slices = Array.from(thisMonthExpenses.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
  const expenseBreakdown = {
    slices,
    total: slices.reduce((s, x) => s + x.value, 0),
  };

  // 4. Laba rugi 6 bulan + laba bersih tahun ini
  const plSeries: Array<{ label: string; gross: number; net: number }> = [];
  for (const m of months) {
    let rev = 0;
    let cogs = 0;
    let exp = 0;
    for (const l of journalLines) {
      const d = new Date(l.journalEntry.transDate);
      if (d.getFullYear() !== m.year || d.getMonth() !== m.month) continue;
      if (l.account.category === "revenue") rev += Number(l.credit) - Number(l.debit);
      if (l.account.category === "cogs") cogs += Number(l.debit) - Number(l.credit);
      if (l.account.category === "expense") exp += Number(l.debit) - Number(l.credit);
    }
    plSeries.push({ label: m.label, gross: rev - cogs, net: rev - cogs - exp });
  }
  const netProfitYear = journalLines
    .filter((l) => new Date(l.journalEntry.transDate).getFullYear() === now.getFullYear())
    .reduce((s, l) => {
      if (l.account.category === "revenue") return s + (Number(l.credit) - Number(l.debit));
      if (l.account.category === "cogs" || l.account.category === "expense") {
        return s - (Number(l.debit) - Number(l.credit));
      }
      return s;
    }, 0);

  return NextResponse.json({
    cashWidgets,
    apAging,
    expenseBreakdown,
    profitLossMonthly: { netProfitYear, series: plSeries },
  });
}
