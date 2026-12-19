import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agt", "Sep", "Okt", "Nov", "Des"];

function getRange(period: string, startStr?: string | null, endStr?: string | null) {
  const now = new Date();
  if (period === "custom" && startStr && endStr) {
    return { start: new Date(startStr), end: new Date(`${endStr}T23:59:59.999Z`) };
  }
  if (period === "last_month") {
    return {
      start: new Date(now.getFullYear(), now.getMonth() - 1, 1),
      end: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999),
    };
  }
  if (period === "this_year") {
    return {
      start: new Date(now.getFullYear(), 0, 1),
      end: new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999),
    };
  }
  if (period === "last_year") {
    return {
      start: new Date(now.getFullYear() - 1, 0, 1),
      end: new Date(now.getFullYear() - 1, 11, 31, 23, 59, 59, 999),
    };
  }
  // Default: this_month
  return {
    start: new Date(now.getFullYear(), now.getMonth(), 1),
    end: new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999),
  };
}

export async function GET(req: Request) {
  try {
    const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const widget = searchParams.get("widget") || "expense";
  const period = searchParams.get("period") || "this_month";
  const { start, end } = getRange(period, searchParams.get("start"), searchParams.get("end"));
  const startIso = start.toISOString();
  const endIso = end.toISOString();

  if (widget === "expense") {
    // Agregasi di SQL, dikelompokkan per nama akun seperti semula.
    // CASE hanya menjumlah baris dengan neto positif per baris
    // (debit - credit > 0), sama seperti filter `if (val > 0)` di kode lama.
    const expenseRows = await prisma.$queryRaw<Array<{ name: string; value: number }>>`
      SELECT
        a."name" AS "name",
        COALESCE(SUM(CASE WHEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) > 0 THEN CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) ELSE 0 END), 0) AS "value"
      FROM "JournalLine" jl
      JOIN "Account" a ON a."id" = jl."accountId"
      JOIN "JournalEntry" je ON je."id" = jl."journalEntryId"
      WHERE a."companyId" = ${session.companyId}
        AND a."category" = 'expense'
        AND je."companyId" = ${session.companyId}
        AND je."status" = 'POSTED'
        AND je."transDate" >= ${startIso}
        AND je."transDate" <= ${endIso}
      GROUP BY a."name"
    `;
    const slices = expenseRows
      .map((r) => ({ name: r.name, value: Number(r.value) }))
      .filter((s) => s.value > 0)
      .sort((a, b) => b.value - a.value);

    return NextResponse.json({
      slices,
      total: slices.reduce((s, x) => s + x.value, 0),
    });
  }

  // Monthly series for cashflow, pl, sales within the selected range
  const months: Array<{ year: number; month: number; label: string }> = [];
  const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);
  while (cursor <= endMonth && months.length < 12) {
    months.push({ year: cursor.getFullYear(), month: cursor.getMonth(), label: MONTH_NAMES[cursor.getMonth()] });
    cursor.setMonth(cursor.getMonth() + 1);
  }

  // Agregasi di SQL per (akun, bulan), pola yang sama seperti
  // dashboard/route.ts (monthlyAgg): strftime('%Y-%m', transDate)
  // setara getFullYear()/getMonth() JS di worker (keduanya UTC).
  // Select akun sempit: hanya id, category, isCashBank.
  const monthKeyOf = (m: { year: number; month: number }) =>
    `${m.year}-${String(m.month + 1).padStart(2, "0")}`;
  // Query jurnal + akun hanya untuk widget yang membutuhkannya
  // (cashflow/pl); widget=sales dan widget tak dikenal tidak membayar
  // pemindaian JournalLine + account.findMany ini.
  const needsJournal = widget === "cashflow" || widget === "pl";
  const monthlyRows = !needsJournal
    ? []
    : await prisma.$queryRaw<
    Array<{ accountId: string; monthKey: string; debit: number; credit: number }>
  >`
    SELECT
      jl."accountId" AS "accountId",
      strftime('%Y-%m', je."transDate") AS "monthKey",
      COALESCE(SUM(CAST(jl."debit" AS REAL)), 0) AS "debit",
      COALESCE(SUM(CAST(jl."credit" AS REAL)), 0) AS "credit"
    FROM "JournalLine" jl
    JOIN "JournalEntry" je ON je."id" = jl."journalEntryId"
    WHERE je."companyId" = ${session.companyId}
      AND je."status" = 'POSTED'
      AND je."transDate" >= ${startIso}
      AND je."transDate" <= ${endIso}
    GROUP BY jl."accountId", strftime('%Y-%m', je."transDate")
  `;
  const widgetAccounts = !needsJournal
    ? []
    : await prisma.account.findMany({
        where: { companyId: session.companyId },
        select: { id: true, category: true, isCashBank: true },
      });
  const accountById = new Map(widgetAccounts.map((a) => [a.id, a] as const));

  if (widget === "cashflow") {
    const series = months.map((m) => {
      const key = monthKeyOf(m);
      let inVal = 0;
      let outVal = 0;
      for (const row of monthlyRows) {
        if (row.monthKey !== key) continue;
        const acc = accountById.get(row.accountId);
        if (!acc?.isCashBank) continue;
        inVal += Number(row.debit);
        outVal += Number(row.credit);
      }
      return { label: m.label, inVal, outVal, net: inVal - outVal };
    });
    return NextResponse.json({ series });
  }

  if (widget === "pl") {
    const series = months.map((m) => {
      const key = monthKeyOf(m);
      let rev = 0;
      let cogs = 0;
      let exp = 0;
      for (const row of monthlyRows) {
        if (row.monthKey !== key) continue;
        const acc = accountById.get(row.accountId);
        if (!acc) continue;
        if (acc.category === "revenue") rev += Number(row.credit) - Number(row.debit);
        if (acc.category === "cogs") cogs += Number(row.debit) - Number(row.credit);
        if (acc.category === "expense") exp += Number(row.debit) - Number(row.credit);
      }
      return { label: m.label, gross: rev - cogs, net: rev - cogs - exp };
    });
    const netProfitYear = series.reduce((s, r) => s + r.net, 0);
    return NextResponse.json({ series, netProfitYear });
  }

  if (widget === "sales") {
    // Agregasi di SQL per bulan: tanpa batas baris, count/total tetap
    // exact seperti semula (tidak ada take yang memotong angka).
    const salesRows = await prisma.$queryRaw<
      Array<{ monthKey: string; count: number; total: number }>
    >`
      SELECT
        strftime('%Y-%m', "transDate") AS "monthKey",
        COUNT(*) AS "count",
        COALESCE(SUM(CAST("grandTotal" AS REAL)), 0) AS "total"
      FROM "SalesInvoice"
      WHERE "companyId" = ${session.companyId}
        AND "status" <> 'VOID'
        AND "transDate" >= ${startIso}
        AND "transDate" <= ${endIso}
      GROUP BY strftime('%Y-%m', "transDate")
    `;
    const salesByMonth = new Map(salesRows.map((r) => [r.monthKey, r] as const));
    const series = months.map((m) => {
      const row = salesByMonth.get(monthKeyOf(m));
      return { label: m.label, value: row ? Number(row.total) : 0 };
    });
    return NextResponse.json({
      series,
      count: salesRows.reduce((s, r) => s + Number(r.count), 0),
      total: salesRows.reduce((s, r) => s + Number(r.total), 0),
    });
  }

  return NextResponse.json({ error: "Widget tidak dikenal" }, { status: 400 });
  } catch (err) {
    console.error("[GET /api/dashboard/widget]", err);
    return NextResponse.json({ error: "Gagal memuat widget dashboard." }, { status: 500 });
  }
}
