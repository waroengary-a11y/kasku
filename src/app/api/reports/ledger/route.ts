import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET(req: Request) {
  try {
    const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const accountId = searchParams.get("accountId");
  const startStr = searchParams.get("startDate");
  const endStr = searchParams.get("endDate");

  // Default rentang: bulan berjalan (tanggal 1 s.d. hari ini, akhir hari).
  // Pemakai yang mengirim startDate/endDate sendiri tetap dihormati,
  // termasuk rentang di luar bulan berjalan. Tidak ada pemakai endpoint
  // ini yang mengirim rentang hari ini (web menghitung buku besar di
  // laporan/page.tsx, APK menghitung lokal dari jurnal), jadi default
  // ini yang berlaku bila dipanggil tanpa parameter.
  const now = new Date();
  const startDate = startStr
    ? new Date(startStr)
    : new Date(now.getFullYear(), now.getMonth(), 1);
  const endDate = endStr
    ? new Date(`${endStr}T23:59:59.999Z`)
    : new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  const accounts = await prisma.account.findMany({
    where: {
      companyId: session.companyId,
      ...(accountId && accountId !== "all" ? { id: accountId } : {}),
    },
    orderBy: { code: "asc" },
  });

  // Select sempit: hanya field yang dipakai pemetaan movements di bawah.
  // Select akun TIDAK dipersempit: respons mengembalikan objek akun utuh
  // (account: acc), jadi mempersempitnya akan mengubah bentuk respons.
  const lines = await prisma.journalLine.findMany({
    where: {
      accountId: { in: accounts.map((a) => a.id) },
      journalEntry: {
        companyId: session.companyId,
        status: "POSTED",
        transDate: { gte: startDate, lte: endDate },
      },
    },
    select: {
      id: true,
      accountId: true,
      description: true,
      debit: true,
      credit: true,
      journalEntry: {
        select: { entryNo: true, transDate: true, memo: true, createdAt: true },
      },
      contact: { select: { name: true } },
    },
    orderBy: [{ journalEntry: { transDate: "asc" } }, { journalEntry: { createdAt: "asc" } }],
    take: 500,
  });

  // Kelompokkan sekali dengan Map (bukan accounts.map + lines.filter).
  const linesByAccount = new Map<string, typeof lines>();
  for (const l of lines) {
    const arr = linesByAccount.get(l.accountId);
    if (arr) arr.push(l);
    else linesByAccount.set(l.accountId, [l]);
  }

  const grouped = accounts.map((acc) => {
    const accLines = linesByAccount.get(acc.id) ?? [];
    let runningBalance = 0;
    const movements = accLines.map((l) => {
      const d = Number(l.debit);
      const c = Number(l.credit);
      runningBalance += acc.normalBalance === "DEBIT" ? d - c : c - d;
      return {
        id: l.id,
        entryNo: l.journalEntry.entryNo,
        transDate: l.journalEntry.transDate,
        memo: l.journalEntry.memo,
        description: l.description,
        contactName: l.contact?.name ?? null,
        debit: d,
        credit: c,
        balance: runningBalance,
      };
    });

    return {
      account: acc,
      endingBalance: runningBalance,
      movements,
    };
  });

  return NextResponse.json({ ledgers: grouped });
  } catch (err) {
    console.error("[GET /api/reports/ledger]", err);
    return NextResponse.json({ error: "Gagal mengambil data buku besar." }, { status: 500 });
  }
}
