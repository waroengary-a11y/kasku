import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

// Saldo kas/bank dihitung di route ini dengan 1 groupBy SQL (bukan 1+N
// aggregate per akun seperti route lama). Bentuk respons TIDAK berubah:
// { accounts: [{ id, code, name, balance }] }.
//
// Rumus yang dipakai adalah rumus LAMA: balance = debit - credit untuk
// SEMUA akun, tanpa memperhatikan normalBalance. Helper
// getCashBankAccountsWithBalance sengaja TIDAK dipakai di sini karena
// helper itu memakai normalBalance (CREDIT: credit - debit), sehingga
// saldo akun CREDIT berbalik tanda dibanding tampilan sekarang.
//
// Dua akun kas/bank live ber-normalBalance CREDIT: 2-20400 CC TOKPED dan
// 2-20500 CC TRAVELOKA (ditemukan di D1 live 2026-12-05). Kedua akun itu
// sengaja memakai rumus lama ini agar saldo yang tampil tidak berubah.
// Akun DEBIT (semua akun bawaan seed: Kas Tunai, Bank BCA) hasilnya sama
// dengan helper maupun route lama.
export async function GET() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const accounts = await prisma.account.findMany({
      where: { companyId: session.companyId, isCashBank: true },
      select: { id: true, code: true, name: true },
      orderBy: { code: "asc" },
    });

    if (accounts.length === 0) return NextResponse.json({ accounts: [] });

    const grouped = await prisma.journalLine.groupBy({
      by: ["accountId"],
      where: {
        accountId: { in: accounts.map((a) => a.id) },
        journalEntry: { companyId: session.companyId, status: "POSTED" },
      },
      _sum: { debit: true, credit: true },
    });

    const totals = new Map(
      grouped.map((g) => [
        g.accountId,
        { debit: Number(g._sum.debit ?? 0), credit: Number(g._sum.credit ?? 0) },
      ])
    );

    const result = accounts.map((acc) => {
      const t = totals.get(acc.id) ?? { debit: 0, credit: 0 };
      return { id: acc.id, code: acc.code, name: acc.name, balance: t.debit - t.credit };
    });

    return NextResponse.json({ accounts: result });
  } catch (err) {
    console.error("[GET /api/accounts/cash-bank]", err);
    return NextResponse.json({ error: "Gagal mengambil data kas dan bank." }, { status: 500 });
  }
}
