import { requirePageSession } from "@/lib/require-page-session";
import { redirect } from "next/navigation";
import { getFirstAllowedPage, hasPagePermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { AppShell } from "@/components/AppShell";
import { CashierShell } from "@/components/CashierShell";
import { DashboardClient, type DashboardPayload } from "@/components/DashboardClient";
import { CashierDashboardClient, type CashierDashboardPayload } from "@/components/CashierDashboardClient";
import { getShiftCashSummary } from "@/lib/pos-shift";
import { headers } from "next/headers";
import { userAgent } from "next/server";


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

export default async function HomeDashboardPage() {
  // Dashboard owner/kasir. Tanpa sesi requirePageSession redirect ke /login.
  const { session, company, isOwner, permissions } = await requirePageSession();

  if (!isOwner) {
    if (!hasPagePermission(permissions, "dashboard") && !hasPagePermission(permissions, "pos")) {
      redirect(getFirstAllowedPage(permissions));
    }
    const activeShift = await prisma.cashierShift.findFirst({
      where: { companyId: company.id, cashierId: session.userId, status: { not: "CLOSED" } },
      orderBy: { openedAt: "desc" },
    });
    const ownActiveShift = activeShift;

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const voidedRows = await prisma.auditLog.findMany({
      where: { companyId: company.id, auditableType: "PosTransaction", action: "VOID" },
      select: { auditableId: true },
    });
    const [shiftSummary, transactions] = await Promise.all([
      ownActiveShift
        ? getShiftCashSummary(company.id, ownActiveShift.id, ownActiveShift.cashAccountId, ownActiveShift.openedAt)
        : Promise.resolve(null),
      prisma.posTransaction.findMany({
        where: ownActiveShift
          ? {
              shiftId: ownActiveShift.id,
              id: { notIn: voidedRows.map((v: { auditableId: string }) => v.auditableId) },
              invoice: { is: { status: { not: "VOID" } } },
            }
          : {
              companyId: company.id,
              cashierId: session.userId,
              createdAt: { gte: todayStart },
              id: { notIn: voidedRows.map((v: { auditableId: string }) => v.auditableId) },
              invoice: { is: { status: { not: "VOID" } } },
            },
        select: {
          id: true,
          transactionNo: true,
          channelId: true,
          paymentMethod: true,
          grandTotal: true,
          createdAt: true,
          invoiceId: true,
          shiftId: true,
          cashierId: true,
        },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    let tunaiCount = 0;
    let tunaiTotal = 0;
    let qrisCount = 0;
    let qrisTotal = 0;
    let otherCount = 0;
    let otherTotal = 0;

    for (const tx of transactions) {
      const amount = Math.round(Number(tx.grandTotal));
      if (tx.paymentMethod === "Tunai") {
        tunaiCount += 1;
        tunaiTotal += amount;
      } else if (tx.paymentMethod === "QRIS") {
        qrisCount += 1;
        qrisTotal += amount;
      } else {
        otherCount += 1;
        otherTotal += amount;
      }
    }

    const totalSales = tunaiTotal + qrisTotal + otherTotal;
    const transactionCount = transactions.length;
    const openingCash = ownActiveShift ? Math.round(Number(ownActiveShift.openingCash)) : 0;
    const otherCashMovement = shiftSummary?.otherCashMovement ?? 0;
    const cashBalance = ownActiveShift
      ? openingCash + (shiftSummary?.cashSales ?? tunaiTotal) + otherCashMovement
      : tunaiTotal;
    const qrisBalance = qrisTotal;
    const otherNonCashBalance = otherTotal;
    const totalBalance = cashBalance + qrisBalance + otherNonCashBalance;

    const cashierPayload: CashierDashboardPayload = {
      periodLabel: ownActiveShift ? "Shift Aktif" : "Hari Ini",
      shift: ownActiveShift
        ? {
            id: ownActiveShift.id,
            status: ownActiveShift.status,
            cashierName: ownActiveShift.cashierName,
            cashAccountName: ownActiveShift.cashAccountName,
            openedAt: ownActiveShift.openedAt.toISOString(),
            openingCash,
            cashSales: shiftSummary?.cashSales ?? tunaiTotal,
            otherCashMovement,
          }
        : null,
      totalBalance,
      cashBalance,
      qrisBalance,
      otherNonCashBalance,
      summary: {
        transactionCount,
        totalSales,
        averageTicket: transactionCount > 0 ? Math.round(totalSales / transactionCount) : 0,
        tunaiCount,
        tunaiTotal,
        qrisCount,
        qrisTotal,
        otherCount,
        otherTotal,
      },
      recentTransactions: transactions.slice(0, 10).map((tx) => ({
        id: tx.id,
        orderNo: tx.transactionNo,
        channelId: tx.channelId,
        paymentMethod: tx.paymentMethod,
        grandTotal: Math.round(Number(tx.grandTotal)),
        createdAt: tx.createdAt.toISOString(),
        invoiceId: tx.invoiceId,
        shiftId: tx.shiftId,
        cashierId: tx.cashierId,
      })),
    };

    return (
      <CashierShell companyName={company.name} userName={session.name}>
        <CashierDashboardClient data={cashierPayload} userName={session.name} />
      </CashierShell>
    );
  }

  const requestHeaders = await headers();
  const deviceType = userAgent({ headers: requestHeaders }).device.type;
  const isMobileView = deviceType === "mobile" || deviceType === "tablet";
  const now = new Date();

  // Last 6 months windows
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

  // Agregat SQL per (akun, bulan) menggantikan journalLine.findMany
  // mentah 6-12 bulan + salesInvoice mentah 6 bulan (desktop): hanya
  // puluhan baris agregat yang keluar dari D1, angka sama persis.
  // Kolom after0..after5 = gerakan setelah akhir tiap bulan (seri
  // saldo kas), posNet = jumlah neto positif per baris (donut biaya
  // lama hanya menjumlah baris debit-credit > 0).
  const monthKeyOf = (m: { year: number; month: number }) =>
    `${m.year}-${String(m.month + 1).padStart(2, "0")}`;
  const monthKeys = months.map(monthKeyOf);
  const currentMonthKey = monthKeys[monthKeys.length - 1];
  const prevMonthKey = monthKeyOf({ year: prevMonthDate.getFullYear(), month: prevMonthDate.getMonth() });
  const yearPrefix = `${now.getFullYear()}-`;
  const endOfMonthStr = months.map((m) => {
    const lastDay = new Date(Date.UTC(m.year, m.month + 1, 0)).getUTCDate();
    return `${m.year}-${String(m.month + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")} 23:59:59`;
  });
  const journalStartIso = journalStart.toISOString();
  const sixMonthStartIso = sixMonthStart.toISOString();

  // Akun dibaca SEKALI (dulu getCashBankAccountsWithBalance membaca
  // ulang akun kas/bank): saldo kas dihitung dari daftar ini.
  const accounts: Array<{
      id: string;
      code: string;
      name: string;
      category: string;
      isCashBank: boolean;
      normalBalance: string;
      subCategory: string | null;
    }> = await prisma.account.findMany({
    where: { companyId: company.id },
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
  });
  const cashAccountIds = accounts.filter((a) => a.isCashBank).map((a) => a.id);

  const [cashGrouped, monthlyAgg, queriedOpenSales, openPurchases, openExpenses, salesAgg] =
    await Promise.all([
      cashAccountIds.length === 0
        ? Promise.resolve([] as Array<{ accountId: string; _sum: { debit: unknown; credit: unknown } }>)
        : prisma.journalLine.groupBy({
            by: ["accountId"],
            where: {
              accountId: { in: cashAccountIds },
              journalEntry: { companyId: company.id, status: "POSTED" },
            },
            _sum: { debit: true, credit: true },
          }),
      prisma.$queryRaw<
        Array<{
          accountId: string;
          monthKey: string;
          debit: number;
          credit: number;
          posNet: number;
          after0: number;
          after1: number;
          after2: number;
          after3: number;
          after4: number;
          after5: number;
        }>
      >`
        SELECT
          jl."accountId" AS "accountId",
          strftime('%Y-%m', je."transDate") AS "monthKey",
          COALESCE(SUM(CAST(jl."debit" AS REAL)), 0) AS "debit",
          COALESCE(SUM(CAST(jl."credit" AS REAL)), 0) AS "credit",
          COALESCE(SUM(CASE WHEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) > 0 THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "posNet",
          COALESCE(SUM(CASE WHEN julianday(je."transDate") > julianday(${endOfMonthStr[0]}) THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "after0",
          COALESCE(SUM(CASE WHEN julianday(je."transDate") > julianday(${endOfMonthStr[1]}) THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "after1",
          COALESCE(SUM(CASE WHEN julianday(je."transDate") > julianday(${endOfMonthStr[2]}) THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "after2",
          COALESCE(SUM(CASE WHEN julianday(je."transDate") > julianday(${endOfMonthStr[3]}) THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "after3",
          COALESCE(SUM(CASE WHEN julianday(je."transDate") > julianday(${endOfMonthStr[4]}) THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "after4",
          COALESCE(SUM(CASE WHEN julianday(je."transDate") > julianday(${endOfMonthStr[5]}) THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "after5"
        FROM "JournalLine" jl
        JOIN "JournalEntry" je ON je."id" = jl."journalEntryId"
        WHERE je."companyId" = ${company.id}
          AND je."status" = 'POSTED'
          AND je."transDate" >= ${journalStartIso}
        GROUP BY jl."accountId", strftime('%Y-%m', je."transDate")
      `,
      isMobileView
        ? Promise.resolve(null)
        : prisma.salesInvoice.findMany({
            where: { companyId: company.id, status: { in: ["OPEN", "PARTIAL"] } },
            select: { dueDate: true, balanceDue: true, transDate: true },
          }),
      prisma.purchaseInvoice.findMany({
        where: { companyId: company.id, status: { in: ["OPEN", "PARTIAL"] } },
        select: { dueDate: true, balanceDue: true, transDate: true },
      }),
      prisma.expense.findMany({
        where: { companyId: company.id, status: { not: "PAID" } },
        select: { dueDate: true, transDate: true, grandTotal: true, paidAmount: true },
      }),
      isMobileView
        ? Promise.resolve([] as Array<{ monthKey: string; count: number; total: number }>)
        : prisma.$queryRaw<Array<{ monthKey: string; count: number; total: number }>>`
            SELECT
              strftime('%Y-%m', "transDate") AS "monthKey",
              COUNT(*) AS "count",
              COALESCE(SUM(CAST("grandTotal" AS REAL)), 0) AS "total"
            FROM "SalesInvoice"
            WHERE "companyId" = ${company.id}
              AND "status" <> 'VOID'
              AND "transDate" >= ${sixMonthStartIso}
            GROUP BY strftime('%Y-%m', "transDate")
          `,
    ]);

  const openSales = queriedOpenSales ?? [];
  const cashAccounts = accounts.filter((a) => a.isCashBank);
  const accountById = new Map(accounts.map((a) => [a.id, a] as const));
  const cashTotals = new Map<string, { debit: number; credit: number }>(
    cashGrouped.map((g) => [
      g.accountId,
      { debit: Number(g._sum.debit ?? 0), credit: Number(g._sum.credit ?? 0) },
    ])
  );
  const cashBalanceById = new Map(
    cashAccounts.map((acc) => {
      const t = cashTotals.get(acc.id) ?? { debit: 0, credit: 0 };
      const balance = acc.normalBalance === "DEBIT" ? t.debit - t.credit : t.credit - t.debit;
      return [acc.id, balance] as const;
    })
  );
  const salesByMonth = new Map<string, { monthKey: string; count: number; total: number }>(
    salesAgg.map((r: { monthKey: string; count: number; total: number }) => [r.monthKey, r] as const)
  );

  // 1. Per-cash-account running balance over 6 months
  const afterByAccount = new Map<string, number[]>();
  for (const r of monthlyAgg) {
    const cur = afterByAccount.get(r.accountId) ?? [0, 0, 0, 0, 0, 0];
    const vals = [r.after0, r.after1, r.after2, r.after3, r.after4, r.after5];
    for (let i = 0; i < 6; i++) cur[i] += Number(vals[i]);
    afterByAccount.set(r.accountId, cur);
  }
  const cashWidgets: DashboardPayload["cashWidgets"] = cashAccounts.map((acc) => {
    const totalBalance = cashBalanceById.get(acc.id) ?? 0;
    const after = afterByAccount.get(acc.id) ?? [0, 0, 0, 0, 0, 0];
    const series = months.map((m, i) => ({
      label: m.label,
      value: totalBalance - after[i],
    }));
    return { id: acc.id, code: acc.code, name: acc.name, balance: totalBalance, series };
  });

  // 2. Aging (include unpaid PurchaseInvoices + unpaid Expenses)
  const openPayables = [
    ...openPurchases.map((p: { dueDate: Date; balanceDue: unknown; transDate: Date }) => ({
      dueDate: p.dueDate,
      transDate: p.transDate,
      balanceDue: Number(p.balanceDue),
    })),
    ...openExpenses
      .map((e: { dueDate: Date | null; transDate: Date; grandTotal: unknown; paidAmount: unknown }) => ({
        dueDate: e.dueDate ?? e.transDate,
        transDate: e.transDate,
        balanceDue: Math.max(0, Number(e.grandTotal) - Number(e.paidAmount)),
      }))
      .filter((e: { balanceDue: number }) => e.balanceDue > 0),
  ];

  const apAging = buildAgingBuckets(openPayables, now);
  const arAging = buildAgingBuckets(
    openSales.map((s: { dueDate: Date; balanceDue: unknown }) => ({ dueDate: s.dueDate, balanceDue: Number(s.balanceDue) })),
    now
  );

  // 3. Expense Breakdown (current month)
  const thisMonthExpenses = new Map<string, number>();
  for (const r of monthlyAgg) {
    if (r.monthKey !== currentMonthKey) continue;
    const acc = accountById.get(r.accountId);
    if (!acc || acc.category !== "expense") continue;
    const val = Number(r.posNet);
    if (val > 0) thisMonthExpenses.set(acc.name, (thisMonthExpenses.get(acc.name) || 0) + val);
  }
  const slices = Array.from(thisMonthExpenses.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
  const expenseBreakdown = {
    slices,
    total: slices.reduce((s, x) => s + x.value, 0),
  };

  // 4. Cash Flow 6 months & Profit/Loss 6 months & Sales 6 months & AR/AP 6 months
  const cashFlowMonthly: DashboardPayload["cashFlowMonthly"] = [];
  const plSeries: DashboardPayload["profitLossMonthly"]["series"] = [];
  const salesSeries: DashboardPayload["salesMonthly"]["series"] = [];
  const arApSeries: DashboardPayload["arApMonthly"]["series"] = [];

  for (let i = 0; i < months.length; i++) {
    const m = months[i];
    const key = monthKeys[i];
    let cashIn = 0;
    let cashOut = 0;
    let rev = 0;
    let cogs = 0;
    let exp = 0;

    for (const r of monthlyAgg) {
      if (r.monthKey !== key) continue;
      const acc = accountById.get(r.accountId);
      if (!acc) continue;
      if (!isMobileView && acc.isCashBank && acc.category === "asset") {
        cashIn += Number(r.debit);
        cashOut += Number(r.credit);
      }
      if (acc.category === "revenue") rev += Number(r.credit) - Number(r.debit);
      if (acc.category === "cogs") cogs += Number(r.debit) - Number(r.credit);
      if (acc.category === "expense") exp += Number(r.debit) - Number(r.credit);
    }

    cashFlowMonthly.push({ label: m.label, inVal: cashIn, outVal: cashOut, net: cashIn - cashOut });
    plSeries.push({ label: m.label, gross: rev - cogs, net: rev - cogs - exp });

    const monthSales = salesByMonth.get(key);
    salesSeries.push({ label: m.label, value: monthSales ? Number(monthSales.total) : 0 });

    const monthAr = isMobileView
      ? 0
      : openSales
          .filter((s) => {
            const d = new Date(s.transDate);
            return d.getFullYear() === m.year && d.getMonth() === m.month;
          })
          .reduce((sum, s) => sum + Number(s.balanceDue), 0);
    const monthAp = isMobileView
      ? 0
      : openPayables
          .filter((p) => {
            const d = new Date(p.transDate);
            return d.getFullYear() === m.year && d.getMonth() === m.month;
          })
          .reduce((sum, p) => sum + p.balanceDue, 0);
    arApSeries.push({ label: m.label, ar: monthAr, ap: monthAp, net: monthAr - monthAp });
  }

  let netProfitYear = 0;
  for (const r of monthlyAgg) {
    if (!r.monthKey.startsWith(yearPrefix)) continue;
    const acc = accountById.get(r.accountId);
    if (!acc) continue;
    if (acc.category === "revenue") netProfitYear += Number(r.credit) - Number(r.debit);
    else if (acc.category === "cogs" || acc.category === "expense") {
      netProfitYear -= Number(r.debit) - Number(r.credit);
    }
  }

  // 5. Net Pergerakan Akun (Kas/Bank + Piutang + Utang)
  const netAccountMovements = isMobileView
    ? []
    : accounts
        .filter((a) => a.isCashBank || a.subCategory === "piutang" || a.subCategory === "utang_usaha")
        .map((acc) => {
          const calc = (fn: (monthKey: string) => boolean) =>
            monthlyAgg
              .filter((r) => r.accountId === acc.id && fn(r.monthKey))
              .reduce(
                (s, r) =>
                  s + (acc.normalBalance === "DEBIT" ? Number(r.debit) - Number(r.credit) : Number(r.credit) - Number(r.debit)),
                0
              );
          return {
            id: acc.id,
            code: acc.code,
            name: acc.name,
            thisMonth: calc((k) => k === currentMonthKey),
            thisYear: calc((k) => k.startsWith(yearPrefix)),
            lastMonth: calc((k) => k === prevMonthKey),
          };
        });

  const thisMonthSales = salesByMonth.get(currentMonthKey);

  const payload: DashboardPayload = {
    cashWidgets,
    apAging,
    arAging,
    expenseBreakdown,
    cashFlowMonthly,
    profitLossMonthly: { netProfitYear, series: plSeries },
    netAccountMovements,
    salesMonthly: {
      thisMonthCount: thisMonthSales ? Number(thisMonthSales.count) : 0,
      thisMonthTotal: thisMonthSales ? Number(thisMonthSales.total) : 0,
      series: salesSeries,
    },
    arApMonthly: {
      apCount: apAging.openCount,
      apTotal: apAging.openTotal,
      arCount: arAging.openCount,
      arTotal: arAging.openTotal,
      series: arApSeries,
    },
  };

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}>
      <DashboardClient
        data={payload}
        companyName={company.name}
        userName={session.name}
        isMobileView={isMobileView}
      />
    </AppShell>
  );
}
