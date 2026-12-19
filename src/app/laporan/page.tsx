import { requirePageSession } from "@/lib/require-page-session";
import { getTrialBalance } from "@/lib/accounting";
import { prisma } from "@/lib/prisma";
import { AppShell } from "@/components/AppShell";
import { ReportsClient } from "@/components/ReportsClient";


export default async function ReportsPage() {
  const { session, company } = await requirePageSession("reports");
  const { rows, sumTrialDebit, sumTrialCredit } = await getTrialBalance(company.id);

  // Buku besar dibatasi 500 baris jurnal TERBARU (semua akun, sama
  // seperti take api/reports/ledger): dulu SELURUH JournalLine POSTED
  // + include dibaca tiap buka /laporan sebelum klik apa pun, dan
  // account.findMany diulang padahal trial balance sudah membacanya.
  // Saldo berjalan tetap persis: saldo awal tiap akun dihitung mundur
  // dari endingBalance trial balance dikurangi neto gerakan yang
  // tampil, jadi saldo akhir buku besar = trial balance. Konsekuensi
  // tampilan: gerakan lama di luar 500 baris terakhir tidak tampil di
  // buku besar halaman ini (angka trial balance tidak berubah).
  const latestLines = await prisma.journalLine.findMany({
    where: { journalEntry: { companyId: company.id, status: "POSTED" } },
    select: {
      id: true,
      accountId: true,
      description: true,
      debit: true,
      credit: true,
      journalEntry: { select: { entryNo: true, transDate: true, memo: true } },
      contact: { select: { name: true } },
    },
    orderBy: [{ journalEntry: { transDate: "desc" } }, { journalEntry: { createdAt: "desc" } }],
    take: 500,
  });
  const lines = [...latestLines].reverse();

  const linesByAccount = new Map<string, typeof lines>();
  for (const l of lines) {
    const arr = linesByAccount.get(l.accountId);
    if (arr) arr.push(l);
    else linesByAccount.set(l.accountId, [l]);
  }

  const ledgers = rows.map(
    (acc: { id: string; code: string; name: string; normalBalance: string; endingBalance: number }) => {
    const accLines = linesByAccount.get(acc.id) ?? [];
    const signed = (d: number, c: number) => (acc.normalBalance === "DEBIT" ? d - c : c - d);
    const shownNet = accLines.reduce((sum, l) => sum + signed(Number(l.debit), Number(l.credit)), 0);
    let running = acc.endingBalance - shownNet;
    const movements = accLines.map((l) => {
      const d = Number(l.debit);
      const c = Number(l.credit);
      running += signed(d, c);
      return {
        id: l.id,
        entryNo: l.journalEntry.entryNo,
        transDate: l.journalEntry.transDate.toISOString(),
        memo: l.journalEntry.memo,
        description: l.description,
        contactName: l.contact?.name ?? null,
        debit: d,
        credit: c,
        balance: running,
      };
    });
    return {
      account: {
        id: acc.id,
        code: acc.code,
        name: acc.name,
        normalBalance: acc.normalBalance,
      },
      endingBalance: running,
      movements,
    };
    }
  );

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo}>
      <ReportsClient
        trialRows={rows}
        sumTrialDebit={sumTrialDebit}
        sumTrialCredit={sumTrialCredit}
        ledgers={ledgers}
      />
    </AppShell>
  );
}
