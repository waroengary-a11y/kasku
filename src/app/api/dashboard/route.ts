import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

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

export async function GET(request: Request) {
  // ?view=desktop (migrasi Pages tahap 4): payload DashboardPayload
  // 9 field penuh persis cabang desktop SSR /home. Tanpa parameter
  // respons mobile 4 field TIDAK berubah (kontrak APK aman).
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });

    // Role sudah dibaca sekali di getSession (P1-5): tanpa query ulang.
    if (!session.isActive) return NextResponse.json({ error: "Akun tidak aktif." }, { status: 403 });
    if (session.roleName !== "Owner") {
      return NextResponse.json({ error: "Hanya owner yang bisa melihat dashboard." }, { status: 403 });
    }

    const companyId = session.companyId;
    const isDesktopView = new URL(request.url).searchParams.get("view") === "desktop";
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
    });
    const cashAccountIds = accounts.filter((a) => a.isCashBank).map((a) => a.id);

    // Agregasi jurnal dihitung di SQL dalam SATU pemindaian rentang
    // JournalLine (dulu monthlyAgg + cashAfterAgg memindai rentang yang
    // sama 2x, cashAfterAgg untuk semua akun padahal hanya kas/bank
    // yang dipakai): per (akun, bulan) total debit/kredit untuk laba
    // rugi/donut/laba tahun berjalan, plus kolom after0..after5 =
    // gerakan (debit-kredit) SETELAH akhir tiap bulan untuk seri saldo
    // kas (dijumlahkan per akun di JS). Filter sama seperti semula:
    // companyId + status POSTED + transDate >= journalStart.
    // strftime('%Y-%m') == getFullYear()/getMonth() JS (UTC di worker);
    // julianday() membandingkan instan yang sama seperti
    // `new Date(transDate) > endOfMonth`, termasuk sepersekian detik.
    const [cashGrouped, monthlyAgg, openPurchases, openExpenses, queriedOpenSales, salesAgg, stockAlertRows] = await Promise.all([
      // Saldo kas/bank all-time: groupBy hanya akun kas/bank (sama
      // seperti getCashBankAccountsWithBalance, tanpa baca akun ulang).
      cashAccountIds.length === 0
        ? Promise.resolve([] as Array<{ accountId: string; _sum: { debit: unknown; credit: unknown } }>)
        : prisma.journalLine.groupBy({
            by: ["accountId"],
            where: {
              accountId: { in: cashAccountIds },
              journalEntry: { companyId, status: "POSTED" },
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
        WHERE je."companyId" = ${companyId}
          AND je."status" = 'POSTED'
          AND je."transDate" >= ${journalStartIso}
        GROUP BY jl."accountId", strftime('%Y-%m', je."transDate")
      `,
      prisma.purchaseInvoice.findMany({
        where: { companyId, status: { in: ["OPEN", "PARTIAL"] } },
        select: { dueDate: true, balanceDue: true, transDate: true },
      }),
      prisma.expense.findMany({
        where: { companyId, status: { not: "PAID" } },
        select: { dueDate: true, transDate: true, grandTotal: true, paidAmount: true },
      }),
      // Desktop saja (SSR mobile melewatinya demi hemat D1).
      isDesktopView
        ? prisma.salesInvoice.findMany({
            where: { companyId, status: { in: ["OPEN", "PARTIAL"] } },
            select: { dueDate: true, balanceDue: true, transDate: true },
          })
        : Promise.resolve(null),
      isDesktopView
        ? prisma.$queryRaw<Array<{ monthKey: string; count: number; total: number }>>`
            SELECT
              strftime('%Y-%m', "transDate") AS "monthKey",
              COUNT(*) AS "count",
              COALESCE(SUM(CAST("grandTotal" AS REAL)), 0) AS "total"
            FROM "SalesInvoice"
            WHERE "companyId" = ${companyId}
              AND "status" <> 'VOID'
              AND "transDate" >= ${new Date(months[0].year, months[0].month, 1).toISOString()}
            GROUP BY strftime('%Y-%m', "transDate")
          `
        : Promise.resolve([] as Array<{ monthKey: string; count: number; total: number }>),
      // Stok habis & hampir habis Beranda owner: SATU query agregat
      // ikut request dashboard yang sudah ada (tanpa polling, tanpa
      // endpoint baru). Batas minimum + satuan stok + resep dibaca
      // dari blob channel-settings (Company.planTier) langsung di
      // SQL lewat JSON1, jadi tidak ada query tambahan untuk itu.
      // Aturan sama persis Inventori: bahan baku (isPurchased),
      // produk beresep dikecualikan, stok gudang utama (default),
      // habis = qty <= 0 (termasuk minus/tanpa baris stok),
      // hampir habis = qty > 0 dan qty <= minStock (minStock > 0).
      // statusCount = total per status sebelum LIMIT 10 baris tampil.
      prisma.$queryRaw<
        Array<{
          productId: string;
          name: string;
          qty: number;
          unit: string;
          minStock: number;
          status: string;
          statusCount: number;
        }>
      >`
        WITH settings AS (
          SELECT CASE WHEN "planTier" LIKE 'ch_v2:%' THEN substr("planTier", 7) ELSE '{}' END AS j
          FROM "Company" WHERE "id" = ${companyId}
        ),
        base AS (
          SELECT
            p."id" AS "productId",
            p."name" AS "name",
            CAST(COALESCE(ws."qtyOnHand", 0) AS REAL) AS "qty",
            COALESCE(json_extract((SELECT j FROM settings), '$.unitConversions."' || p."id" || '".stockUnit'), p."unit") AS "unit",
            COALESCE(CAST(json_extract((SELECT j FROM settings), '$.minStocks."' || p."id" || '"') AS REAL), 0) AS "minStock"
          FROM "Product" p
          LEFT JOIN "WarehouseStock" ws
            ON ws."productId" = p."id"
           AND ws."warehouseId" = (
             SELECT w."id" FROM "Warehouse" w
             WHERE w."companyId" = p."companyId"
             ORDER BY w."isDefault" DESC, w."name" ASC
             LIMIT 1
           )
          WHERE p."companyId" = ${companyId}
            AND p."isPurchased" = 1
            AND COALESCE(json_array_length(json_extract((SELECT j FROM settings), '$.recipes."' || p."id" || '"')), 0) = 0
        ),
        alerts AS (
          SELECT *, CASE WHEN "qty" <= 0 THEN 'habis' ELSE 'low' END AS "status"
          FROM base
          WHERE "qty" <= 0 OR ("minStock" > 0 AND "qty" <= "minStock")
        )
        SELECT *, COUNT(*) OVER (PARTITION BY "status") AS "statusCount"
        FROM alerts
        ORDER BY CASE "status" WHEN 'habis' THEN 0 ELSE 1 END, "qty" ASC, "name" ASC
        LIMIT 10
      `,
    ]);

    const cashAccounts = accounts.filter((a) => a.isCashBank);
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

    // 1. Per-cash-account running balance over 6 months.
    //    Saldo akhir bulan = totalBalance - gerakan setelah akhir
    //    bulan itu (sudah diagregasi di SQL sebagai after0..after5).
    const afterByAccount = new Map<string, number[]>();
    for (const r of monthlyAgg) {
      const cur = afterByAccount.get(r.accountId) ?? [0, 0, 0, 0, 0, 0];
      const vals = [r.after0, r.after1, r.after2, r.after3, r.after4, r.after5];
      for (let i = 0; i < 6; i++) cur[i] += Number(vals[i]);
      afterByAccount.set(r.accountId, cur);
    }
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

    type StockAlertRow = {
      productId: string;
      name: string;
      qty: number;
      unit: string;
      minStock: number;
      status: string;
      statusCount: number;
    };
    const stockAlerts = {
      habisCount: Number(stockAlertRows.find((r: StockAlertRow) => r.status === "habis")?.statusCount ?? 0),
      lowCount: Number(stockAlertRows.find((r: StockAlertRow) => r.status === "low")?.statusCount ?? 0),
      items: stockAlertRows.map((r: StockAlertRow) => ({
        productId: r.productId,
        name: r.name,
        qty: Number(r.qty),
        unit: r.unit,
        minStock: Number(r.minStock),
        status: r.status === "habis" ? ("habis" as const) : ("low" as const),
      })),
    };

    if (!isDesktopView) {
      return NextResponse.json({
        cashWidgets,
        apAging,
        expenseBreakdown,
        profitLossMonthly: { netProfitYear, series: plSeries },
        stockAlerts,
      });
    }

    // --- Cabang desktop: derivasi persis SSR /home owner desktop ---
    const openSales = queriedOpenSales ?? [];
    const arAging = buildAgingBuckets(
      openSales.map((x: { dueDate: Date; balanceDue: unknown }) => ({
        dueDate: x.dueDate,
        balanceDue: Number(x.balanceDue),
      })),
      now
    );
    // Donut biaya desktop memakai posNet per baris jurnal (SSR),
    // beda dari mobile API (neto per akun) — dipertahankan per view.
    const desktopExpenses = new Map<string, number>();
    for (const row of monthlyAgg) {
      if (row.monthKey !== currentMonthKey) continue;
      const acc = accountById.get(row.accountId);
      if (!acc || acc.category !== "expense") continue;
      const val = Number(row.posNet);
      if (val > 0) desktopExpenses.set(acc.name, (desktopExpenses.get(acc.name) || 0) + val);
    }
    const desktopSlices = Array.from(desktopExpenses.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
    const salesByMonth = new Map<string, { monthKey: string; count: number; total: number }>(
      (salesAgg as Array<{ monthKey: string; count: number; total: number }>).map((r) => [r.monthKey, r] as const)
    );
    const prevMonthKey = monthKeyOf({ year: prevMonthDate.getFullYear(), month: prevMonthDate.getMonth() });
    const cashFlowMonthly = months.map((m, i) => {
      let cashIn = 0;
      let cashOut = 0;
      for (const row of monthlyAgg) {
        if (row.monthKey !== monthKeys[i]) continue;
        const acc = accountById.get(row.accountId);
        if (!acc || !acc.isCashBank || acc.category !== "asset") continue;
        cashIn += Number(row.debit);
        cashOut += Number(row.credit);
      }
      return { label: m.label, inVal: cashIn, outVal: cashOut, net: cashIn - cashOut };
    });
    const salesSeries = months.map((m, i) => {
      const monthSales = salesByMonth.get(monthKeys[i]);
      return { label: m.label, value: monthSales ? Number(monthSales.total) : 0 };
    });
    const arApSeries = months.map((m) => {
      const monthAr = openSales
        .filter((x: { transDate: Date }) => {
          const d = new Date(x.transDate);
          return d.getFullYear() === m.year && d.getMonth() === m.month;
        })
        .reduce((sum: number, x: { balanceDue: unknown }) => sum + Number(x.balanceDue), 0);
      const monthAp = openPayables
        .filter((x) => {
          const d = new Date(x.transDate);
          return d.getFullYear() === m.year && d.getMonth() === m.month;
        })
        .reduce((sum, x) => sum + x.balanceDue, 0);
      return { label: m.label, ar: monthAr, ap: monthAp, net: monthAr - monthAp };
    });
    const netAccountMovements = accounts
      .filter((a) => a.isCashBank || a.subCategory === "piutang" || a.subCategory === "utang_usaha")
      .map((acc) => {
        const calc = (fn: (monthKey: string) => boolean) =>
          monthlyAgg
            .filter((r: { accountId: string; monthKey: string }) => r.accountId === acc.id && fn(r.monthKey))
            .reduce(
              (sum: number, r: { debit: number; credit: number }) =>
                sum + (acc.normalBalance === "DEBIT" ? Number(r.debit) - Number(r.credit) : Number(r.credit) - Number(r.debit)),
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
    return NextResponse.json({
      cashWidgets,
      apAging,
      arAging,
      expenseBreakdown: {
        slices: desktopSlices,
        total: desktopSlices.reduce((sum, x) => sum + x.value, 0),
      },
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
      stockAlerts,
    });
  } catch (e) {
    console.error("[dashboard] GET /api/dashboard gagal:", e);
    return NextResponse.json({ error: "Gagal memuat dashboard." }, { status: 500 });
  }
}
