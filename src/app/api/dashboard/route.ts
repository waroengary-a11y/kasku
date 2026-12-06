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
//
// Agregat jurnal dihitung di SQL ($queryRaw), bukan dengan menarik
// semua baris jurnal lalu menghitung di JS — supaya endpoint ini
// ringan dan tidak 500 saat cold start. Handler dibungkus try/catch:
// gagal -> JSON { error } status 500, bukan 500 kosong.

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
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });

    // Role sudah dibaca sekali di getSession (P1-5): tanpa query ulang.
    if (!session.isActive) return NextResponse.json({ error: "Akun tidak aktif." }, { status: 403 });
    if (session.roleName !== "Owner") {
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

    // Kunci bulan "YYYY-MM" (UTC — worker jalan di UTC, sama seperti
    // getFullYear()/getMonth() pada Date di kode lama) dan akhir tiap
    // bulan "YYYY-MM-DD 23:59:59" untuk agregasi SQL di bawah.
    const monthKeyOf = (m: { year: number; month: number }) =>
      `${m.year}-${String(m.month + 1).padStart(2, "0")}`;
    const monthKeys = months.map(monthKeyOf);
    const endOfMonthStr = months.map((m) => {
      const lastDay = new Date(Date.UTC(m.year, m.month + 1, 0)).getUTCDate();
      return `${m.year}-${String(m.month + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")} 23:59:59`;
    });
    const journalStartIso = journalStart.toISOString();

    // Agregasi jurnal dihitung di SQL (bukan tarik semua baris lalu
    // hitung di JS): monthlyAgg + cashAfterAgg di bawah hanya
    // mengembalikan puluhan baris agregat. Filter keduanya SAMA
    // seperti findMany lama: companyId + status POSTED +
    // transDate >= journalStart.
    const [accounts, cashBalances, monthlyAgg, cashAfterAgg, openPurchases, openExpenses] =
      await Promise.all([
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
        // monthlyAgg: per (akun, bulan) total debit/kredit — untuk laba
        // rugi, donut biaya, dan laba tahun berjalan. strftime('%Y-%m')
        // == getFullYear()/getMonth() JS (keduanya UTC di worker).
        prisma.$queryRaw<
          Array<{ accountId: string; monthKey: string; debit: number; credit: number }>
        >`
          SELECT
            jl."accountId" AS "accountId",
            strftime('%Y-%m', je."transDate") AS "monthKey",
            COALESCE(SUM(CAST(jl."debit" AS REAL)), 0) AS "debit",
            COALESCE(SUM(CAST(jl."credit" AS REAL)), 0) AS "credit"
          FROM "JournalLine" jl
          JOIN "JournalEntry" je ON je."id" = jl."journalEntryId"
          WHERE je."companyId" = ${companyId}
            AND je."status" = 'POSTED'
            AND je."transDate" >= ${journalStartIso}
          GROUP BY jl."accountId", strftime('%Y-%m', je."transDate")
        `,
        // cashAfterAgg: per akun, gerakan (debit-kredit) SETELAH akhir
        // tiap bulan — untuk seri saldo kas 6 bulan. julianday()
        // membandingkan instan yang sama seperti
        // `new Date(transDate) > endOfMonth` di kode lama, termasuk
        // sepersekian detik.
        prisma.$queryRaw<
          Array<{
            accountId: string;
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
            COALESCE(SUM(CASE WHEN julianday(je."transDate") > julianday(${endOfMonthStr[0]}) THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "after0",
            COALESCE(SUM(CASE WHEN julianday(je."transDate") > julianday(${endOfMonthStr[1]}) THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "after1",
            COALESCE(SUM(CASE WHEN julianday(je."transDate") > julianday(${endOfMonthStr[2]}) THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "after2",
            COALESCE(SUM(CASE WHEN julianday(je."transDate") > julianday(${endOfMonthStr[3]}) THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "after3",
            COALESCE(SUM(CASE WHEN julianday(je."transDate") > julianday(${endOfMonthStr[4]}) THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "after4",
            COALESCE(SUM(CASE WHEN julianday(je."transDate") > julianday(${endOfMonthStr[5]}) THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "after5"
          FROM "JournalLine" jl
          JOIN "JournalEntry" je ON je."id" = jl."journalEntryId"
          WHERE je."companyId" = ${companyId}
            AND je."status" = 'POSTED'
            AND je."transDate" >= ${journalStartIso}
          GROUP BY jl."accountId"
        `,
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

    // 1. Per-cash-account running balance over 6 months.
    //    Saldo akhir bulan = totalBalance - gerakan setelah akhir
    //    bulan itu (sudah diagregasi di SQL sebagai after0..after5).
    const afterByAccount = new Map<string, number[]>(
      cashAfterAgg.map(
        (r): [string, number[]] => [
          r.accountId,
          [r.after0, r.after1, r.after2, r.after3, r.after4, r.after5].map((v) => Number(v)),
        ]
      )
    );
    const cashWidgets = cashAccounts.map((acc) => {
      const totalBalance = cashBalanceById.get(acc.id) ?? 0;
      const after = afterByAccount.get(acc.id) ?? [0, 0, 0, 0, 0, 0];
      const series = months.map((m, i) => ({
        label: m.label,
        value: totalBalance - after[i],
      }));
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

    // Satu loop agregat ini menggantikan 3 loop terpisah di kode lama
    // (donut, laba rugi, laba tahun berjalan) dengan hasil yang sama.
    // Pengelompokan bulan memakai monthKey YYYY-MM dari strftime,
    // setara getFullYear dan getMonth di JS (keduanya UTC di worker).
    const accountById = new Map(accounts.map((a) => [a.id, a] as const));
    const currentMonthKey = monthKeys[monthKeys.length - 1];
    const yearPrefix = `${now.getFullYear()}-`;
    const plByMonth = new Map<string, { rev: number; cogs: number; exp: number }>();
    const thisMonthExpenses = new Map<string, number>();
    let netProfitYear = 0;
    for (const row of monthlyAgg) {
      const acc = accountById.get(row.accountId);
      if (!acc) continue;
      const debit = Number(row.debit);
      const credit = Number(row.credit);
      const cat = acc.category;
      const pm = plByMonth.get(row.monthKey) ?? { rev: 0, cogs: 0, exp: 0 };
      if (cat === "revenue") pm.rev += credit - debit;
      else if (cat === "cogs") pm.cogs += debit - credit;
      else if (cat === "expense") pm.exp += debit - credit;
      plByMonth.set(row.monthKey, pm);
      if (cat === "expense" && row.monthKey === currentMonthKey) {
        const val = debit - credit;
        if (val > 0) thisMonthExpenses.set(acc.name, (thisMonthExpenses.get(acc.name) || 0) + val);
      }
      if (row.monthKey.startsWith(yearPrefix)) {
        if (cat === "revenue") netProfitYear += credit - debit;
        else if (cat === "cogs" || cat === "expense") netProfitYear -= debit - credit;
      }
    }
    const slices = Array.from(thisMonthExpenses.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
    const expenseBreakdown = {
      slices,
      total: slices.reduce((s, x) => s + x.value, 0),
    };

    // 4. Laba rugi 6 bulan (dari plByMonth yang dihitung di atas)
    const plSeries: Array<{ label: string; gross: number; net: number }> = months.map((m, i) => {
      const pm = plByMonth.get(monthKeys[i]) ?? { rev: 0, cogs: 0, exp: 0 };
      return { label: m.label, gross: pm.rev - pm.cogs, net: pm.rev - pm.cogs - pm.exp };
    });

    return NextResponse.json({
      cashWidgets,
      apAging,
      expenseBreakdown,
      profitLossMonthly: { netProfitYear, series: plSeries },
    });
  } catch (e) {
    console.error("[dashboard] GET /api/dashboard gagal:", e);
    return NextResponse.json({ error: "Gagal memuat dashboard." }, { status: 500 });
  }
}
