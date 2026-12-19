import { prisma } from "@/lib/prisma";
import { ensureD1Indexes } from "./d1-indexes";

export interface JournalLineInput {
  accountId: string;
  contactId?: string | null;
  debit: number;
  credit: number;
  description?: string | null;
}

export function formatIDR(value: number | string) {
  const num = Number(value) || 0;
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(num);
}

type AccountingDbClient = Pick<typeof prisma, "numberSequence" | "company" | "journalEntry">;

export async function getNextDocNumber(
  companyId: string,
  docType: string,
  db: Pick<typeof prisma, "numberSequence"> = prisma,
): Promise<string> {
  const seq = await db.numberSequence.upsert({
    where: { companyId_docType: { companyId, docType } },
    update: { nextNumber: { increment: 1 } },
    create: { companyId, docType, prefix: `${docType}-`, nextNumber: 2, padding: 4 },
  });
  // Because update incremented nextNumber, the assigned number is nextNumber - 1
  const assigned = seq.nextNumber - 1;
  return `${seq.prefix}${String(assigned).padStart(seq.padding, "0")}`;
}

export async function createBalancedJournal(params: {
  companyId: string;
  transDate: Date;
  memo: string;
  sourceType?: string;
  sourceId?: string;
  entryNo?: string;
  lines: JournalLineInput[];
}, db: AccountingDbClient = prisma) {
  const { companyId, transDate, memo, sourceType = "MANUAL", sourceId, lines } = params;

  if (!lines || lines.length < 2) {
    throw new Error("Jurnal minimal harus memiliki 2 baris (Debit & Kredit).");
  }

  let totalDebit = 0;
  let totalCredit = 0;
  for (const l of lines) {
    const d = Number(l.debit) || 0;
    const c = Number(l.credit) || 0;
    if (d < 0 || c < 0) throw new Error("Nilai debit/kredit tidak boleh negatif.");
    if (d === 0 && c === 0) throw new Error("Setiap baris jurnal harus memiliki nilai debit atau kredit.");
    totalDebit += d;
    totalCredit += c;
  }

  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new Error(
      `Jurnal tidak seimbang: Total Debit (${formatIDR(totalDebit)}) ≠ Total Kredit (${formatIDR(totalCredit)}).`
    );
  }

  const company = await db.company.findUnique({ where: { id: companyId } });
  if (company?.lockDate && transDate <= company.lockDate) {
    throw new Error("Tanggal transaksi berada pada periode yang sudah dikunci (Lock Date).");
  }

  const entryNo = params.entryNo || (await getNextDocNumber(companyId, "JRN", db));

  return db.journalEntry.create({
    data: {
      companyId,
      entryNo,
      transDate,
      memo,
      sourceType,
      sourceId,
      status: "POSTED",
      lines: {
        create: lines.map((l) => ({
          accountId: l.accountId,
          contactId: l.contactId || null,
          debit: Number(l.debit) || 0,
          credit: Number(l.credit) || 0,
          description: l.description || null,
        })),
      },
    },
    include: {
      lines: { include: { account: true, contact: true } },
    },
  });
}

// ─── Snapshot saldo per akun (hemat kuota baca D1) ──────────────
//
// Dulu getTrialBalance/getCashBankAccountsWithBalance memindai
// JournalLine all-time tiap panggilan. Sekarang total POSTED sebelum
// awal bulan berjalan (UTC) disimpan sekali di tabel runtime
// journal_balance_snapshots; panggilan berikutnya hanya membaca
// snapshot (~sejumlah akun) + delta bulan berjalan (transDate >=
// cutoff, range scan index JournalEntry companyId+status+transDate).
//
// transDate di D1 adalah TEXT ISO UTC (adapter Prisma menulis
// "2026-12-01T00:00:00.000+00:00", jalur raw pos-checkout menulis
// "...Z"), jadi perbandingan leksikografis terhadap cutoff format
// "+00:00" sama dengan perbandingan instan — termasuk tepat di
// batas cutoff untuk kedua format. Partisi snapshot (< cutoff) dan
// delta (>= cutoff) selalu komplementer persis.
//
// Keamanan backdate: trigger SQLite pada JournalEntry/JournalLine
// (INSERT/UPDATE/DELETE) menghapus snapshot perusahaan bila jurnal
// POSTED terkait ber-transDate < cutoff snapshot. Transaksi bulan
// berjalan tidak menyentuh snapshot. Hapus JournalEntry ikut
// ter-cover trigger entry-nya (cascade FK ke JournalLine tidak
// menyalakan trigger baris di SQLite, tapi OLD entry cukup).
// Bila tabel/trigger gagal dibuat atau tidak terverifikasi lengkap,
// snapshot TIDAK dipakai — fallback pemindaian lama.

type AccountTotals = Map<string, { debit: number; credit: number }>;

function currentMonthCutoff(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

// Format sama persis dengan serialisasi DateTime adapter Prisma D1.
function isoText(date: Date): string {
  return date.toISOString().replace("Z", "+00:00");
}

const SNAPSHOT_TABLE_SQL = `CREATE TABLE IF NOT EXISTS "journal_balance_snapshots" (
    "companyId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "cutoffDate" TEXT NOT NULL,
    "debitTotal" REAL NOT NULL DEFAULT 0,
    "creditTotal" REAL NOT NULL DEFAULT 0,
    "updatedAt" TEXT NOT NULL,
    PRIMARY KEY ("companyId", "accountId", "cutoffDate")
)`;

// Nama ber-versi: definisi berubah = naikkan versi, trigger lama
// tidak diam-diam dipakai (CREATE TRIGGER IF NOT EXISTS per nama).
const SNAPSHOT_TRIGGERS: Array<{ name: string; sql: string }> = [
  {
    name: "jbs_journal_entry_insert_v1",
    sql: `CREATE TRIGGER IF NOT EXISTS "jbs_journal_entry_insert_v1"
      AFTER INSERT ON "JournalEntry"
      WHEN NEW."status" = 'POSTED'
      BEGIN
        DELETE FROM "journal_balance_snapshots"
        WHERE "companyId" = NEW."companyId" AND NEW."transDate" < "cutoffDate";
      END`,
  },
  {
    name: "jbs_journal_entry_update_v1",
    sql: `CREATE TRIGGER IF NOT EXISTS "jbs_journal_entry_update_v1"
      AFTER UPDATE ON "JournalEntry"
      BEGIN
        DELETE FROM "journal_balance_snapshots"
        WHERE (OLD."companyId" IS NOT NEW."companyId"
               OR OLD."status" IS NOT NEW."status"
               OR OLD."transDate" IS NOT NEW."transDate")
          AND (("companyId" = OLD."companyId" AND OLD."status" = 'POSTED' AND OLD."transDate" < "cutoffDate")
            OR ("companyId" = NEW."companyId" AND NEW."status" = 'POSTED' AND NEW."transDate" < "cutoffDate"));
      END`,
  },
  {
    name: "jbs_journal_entry_delete_v1",
    sql: `CREATE TRIGGER IF NOT EXISTS "jbs_journal_entry_delete_v1"
      AFTER DELETE ON "JournalEntry"
      WHEN OLD."status" = 'POSTED'
      BEGIN
        DELETE FROM "journal_balance_snapshots"
        WHERE "companyId" = OLD."companyId" AND OLD."transDate" < "cutoffDate";
      END`,
  },
  {
    name: "jbs_journal_line_insert_v1",
    sql: `CREATE TRIGGER IF NOT EXISTS "jbs_journal_line_insert_v1"
      AFTER INSERT ON "JournalLine"
      BEGIN
        DELETE FROM "journal_balance_snapshots"
        WHERE "companyId" = (SELECT "companyId" FROM "JournalEntry" WHERE "id" = NEW."journalEntryId" AND "status" = 'POSTED')
          AND "cutoffDate" > (SELECT "transDate" FROM "JournalEntry" WHERE "id" = NEW."journalEntryId" AND "status" = 'POSTED');
      END`,
  },
  {
    name: "jbs_journal_line_update_v1",
    sql: `CREATE TRIGGER IF NOT EXISTS "jbs_journal_line_update_v1"
      AFTER UPDATE ON "JournalLine"
      BEGIN
        DELETE FROM "journal_balance_snapshots"
        WHERE (OLD."journalEntryId" IS NOT NEW."journalEntryId"
               OR OLD."accountId" IS NOT NEW."accountId"
               OR OLD."debit" IS NOT NEW."debit"
               OR OLD."credit" IS NOT NEW."credit")
          AND "companyId" = (SELECT "companyId" FROM "JournalEntry" WHERE "id" = OLD."journalEntryId" AND "status" = 'POSTED')
          AND "cutoffDate" > (SELECT "transDate" FROM "JournalEntry" WHERE "id" = OLD."journalEntryId" AND "status" = 'POSTED');
        DELETE FROM "journal_balance_snapshots"
        WHERE (OLD."journalEntryId" IS NOT NEW."journalEntryId"
               OR OLD."accountId" IS NOT NEW."accountId"
               OR OLD."debit" IS NOT NEW."debit"
               OR OLD."credit" IS NOT NEW."credit")
          AND "companyId" = (SELECT "companyId" FROM "JournalEntry" WHERE "id" = NEW."journalEntryId" AND "status" = 'POSTED')
          AND "cutoffDate" > (SELECT "transDate" FROM "JournalEntry" WHERE "id" = NEW."journalEntryId" AND "status" = 'POSTED');
      END`,
  },
  {
    name: "jbs_journal_line_delete_v1",
    sql: `CREATE TRIGGER IF NOT EXISTS "jbs_journal_line_delete_v1"
      AFTER DELETE ON "JournalLine"
      BEGIN
        DELETE FROM "journal_balance_snapshots"
        WHERE "companyId" = (SELECT "companyId" FROM "JournalEntry" WHERE "id" = OLD."journalEntryId" AND "status" = 'POSTED')
          AND "cutoffDate" > (SELECT "transDate" FROM "JournalEntry" WHERE "id" = OLD."journalEntryId" AND "status" = 'POSTED');
      END`,
  },
];

let snapshotInfraPromise: Promise<boolean> | null = null;

// true hanya bila tabel ada DAN keenam trigger terverifikasi ada.
// Kegagalan tidak di-cache: isolate/request berikutnya mencoba lagi,
// selama itu pemanggil memakai cara lama.
function ensureSnapshotInfra(): Promise<boolean> {
  if (!snapshotInfraPromise) {
    snapshotInfraPromise = (async (): Promise<boolean> => {
      await prisma.$executeRawUnsafe(SNAPSHOT_TABLE_SQL);
      const readTriggerNames = async (): Promise<Set<string>> => {
        const rows = (await prisma.$queryRawUnsafe(
          `SELECT "name" FROM "sqlite_master" WHERE "type" = 'trigger' AND "name" LIKE 'jbs\\_%' ESCAPE '\\'`,
        )) as Array<{ name: string }>;
        return new Set(rows.map((r: { name: string }) => r.name));
      };
      const existing = await readTriggerNames();
      const missing = SNAPSHOT_TRIGGERS.filter((t) => !existing.has(t.name));
      if (missing.length > 0) {
        for (const trigger of missing) {
          await prisma.$executeRawUnsafe(trigger.sql);
        }
        // Selama trigger belum lengkap, edit backdate bisa lolos
        // tanpa membatalkan snapshot lama — buang semuanya, dibangun
        // ulang pada kebutuhan pertama berikutnya.
        await prisma.$executeRawUnsafe(`DELETE FROM "journal_balance_snapshots"`);
        const verified = await readTriggerNames();
        if (!SNAPSHOT_TRIGGERS.every((t) => verified.has(t.name))) {
          snapshotInfraPromise = null;
          return false;
        }
      }
      return true;
    })().catch(() => {
      snapshotInfraPromise = null;
      return false;
    });
  }
  return snapshotInfraPromise;
}

// Satu pemindaian lama (transDate < cutoff), hasilnya baris per akun
// perusahaan — termasuk akun tanpa jurnal (total 0) supaya keberadaan
// baris menandai snapshot bulan ini sudah dibangun. INSERT..SELECT
// satu statement = atomik di D1 terhadap trigger pembatal: backdate
// yang commit sebelum statement ini terbaca di dalamnya, yang sesudah
// menghapus baris hasilnya. Parameter: cutoff, updatedAt, companyId,
// cutoff, companyId.
const SNAPSHOT_BUILD_SQL = `INSERT INTO "journal_balance_snapshots" ("companyId", "accountId", "cutoffDate", "debitTotal", "creditTotal", "updatedAt")
  SELECT a."companyId", a."id", ?, COALESCE(t."debitTotal", 0), COALESCE(t."creditTotal", 0), ?
  FROM "Account" a
  LEFT JOIN (
    SELECT jl."accountId" AS "accountId",
           SUM(CAST(jl."debit" AS REAL)) AS "debitTotal",
           SUM(CAST(jl."credit" AS REAL)) AS "creditTotal"
    FROM "JournalLine" jl
    JOIN "JournalEntry" je ON je."id" = jl."journalEntryId"
    WHERE je."companyId" = ? AND je."status" = 'POSTED' AND je."transDate" < ?
    GROUP BY jl."accountId"
  ) t ON t."accountId" = a."id"
  WHERE a."companyId" = ?
  ON CONFLICT("companyId", "accountId", "cutoffDate") DO UPDATE SET
    "debitTotal" = excluded."debitTotal",
    "creditTotal" = excluded."creditTotal",
    "updatedAt" = excluded."updatedAt"`;

// Total snapshot perusahaan untuk cutoff ini; dibangun otomatis pada
// kebutuhan pertama bulan berjalan. Null = infrastruktur tidak
// terverifikasi/gagal, pemanggil wajib fallback cara lama. Pemanggil
// harus memastikan perusahaan punya akun (tanpa akun, build menulis
// 0 baris dan akan diulang tiap panggilan).
async function getSnapshotTotals(companyId: string, cutoff: Date): Promise<AccountTotals | null> {
  if (!(await ensureSnapshotInfra())) return null;
  const cutoffStr = isoText(cutoff);
  const selectSql = `SELECT "accountId", "debitTotal", "creditTotal" FROM "journal_balance_snapshots" WHERE "companyId" = ? AND "cutoffDate" = ?`;
  type SnapshotRow = { accountId: string; debitTotal: number; creditTotal: number };
  try {
    let rows = (await prisma.$queryRawUnsafe(selectSql, companyId, cutoffStr)) as SnapshotRow[];
    if (rows.length === 0) {
      await prisma.$executeRawUnsafe(
        SNAPSHOT_BUILD_SQL,
        cutoffStr,
        isoText(new Date()),
        companyId,
        cutoffStr,
        companyId,
      );
      // Snapshot bulan-bulan sebelumnya tidak dipakai lagi.
      await prisma
        .$executeRawUnsafe(
          `DELETE FROM "journal_balance_snapshots" WHERE "companyId" = ? AND "cutoffDate" < ?`,
          companyId,
          cutoffStr,
        )
        .catch(() => undefined);
      rows = (await prisma.$queryRawUnsafe(selectSql, companyId, cutoffStr)) as SnapshotRow[];
    }
    return new Map<string, { debit: number; credit: number }>(
      rows.map((r: SnapshotRow) => [
        r.accountId,
        { debit: Number(r.debitTotal) || 0, credit: Number(r.creditTotal) || 0 },
      ]),
    );
  } catch {
    return null;
  }
}

// Agregat JournalLine POSTED per akun, cara lama (juga dipakai untuk
// delta bulan berjalan dan rentang historis).
async function groupedJournalTotals(
  companyId: string,
  range: { gte?: Date; lte?: Date },
  accountIds?: string[],
): Promise<AccountTotals> {
  const dateFilter: { gte?: Date; lte?: Date } = {};
  if (range.gte) dateFilter.gte = range.gte;
  if (range.lte) dateFilter.lte = range.lte;
  const grouped = (await prisma.journalLine.groupBy({
    by: ["accountId"],
    where: {
      ...(accountIds ? { accountId: { in: accountIds } } : {}),
      journalEntry: {
        companyId,
        status: "POSTED",
        ...(range.gte || range.lte ? { transDate: dateFilter } : {}),
      },
    },
    _sum: { debit: true, credit: true },
  })) as unknown as Array<{
    accountId: string;
    _sum: { debit: unknown; credit: unknown };
  }>;
  return new Map<string, { debit: number; credit: number }>(
    grouped.map((g) => [
      g.accountId,
      { debit: Number(g._sum.debit ?? 0), credit: Number(g._sum.credit ?? 0) },
    ]),
  );
}

// Snapshot (< cutoff) + delta [cutoff, endDate]. Null bila snapshot
// tidak bisa dipercaya — pemanggil fallback pemindaian lama.
async function totalsWithSnapshot(
  companyId: string,
  cutoff: Date,
  endDate?: Date,
  accountIds?: string[],
): Promise<AccountTotals | null> {
  const totals = await getSnapshotTotals(companyId, cutoff);
  if (!totals) return null;
  const delta = await groupedJournalTotals(companyId, { gte: cutoff, lte: endDate }, accountIds);
  for (const [accountId, t] of delta) {
    const base = totals.get(accountId) ?? { debit: 0, credit: 0 };
    totals.set(accountId, { debit: base.debit + t.debit, credit: base.credit + t.credit });
  }
  return totals;
}

export async function getTrialBalance(companyId: string, startDate?: Date, endDate?: Date) {
  await ensureD1Indexes().catch(() => undefined);
  type TrialAccount = {
    id: string;
    code: string;
    name: string;
    category: string;
    normalBalance: string;
    isCashBank: boolean;
  };
  const accounts = (await prisma.account.findMany({
    where: { companyId },
    select: {
      id: true,
      code: true,
      name: true,
      category: true,
      normalBalance: true,
      isCashBank: true,
    },
    orderBy: { code: "asc" },
  })) as unknown as TrialAccount[];

  if (accounts.length === 0) {
    return { rows: [], sumTrialDebit: 0, sumTrialCredit: 0 };
  }

  const cutoff = currentMonthCutoff();
  let totals: AccountTotals | null = null;
  if (!startDate && (!endDate || endDate >= cutoff)) {
    // Kumulatif sampai endDate (atau all-time): snapshot + delta.
    totals = await totalsWithSnapshot(companyId, cutoff, endDate);
  } else if (startDate && startDate >= cutoff) {
    // Rentang murni bulan berjalan: cukup delta terindeks.
    totals = await groupedJournalTotals(companyId, { gte: startDate, lte: endDate });
  }
  if (!totals) {
    // Rentang historis (startDate/endDate sebelum cutoff) atau
    // snapshot tidak terverifikasi: cara lama, terindeks per rentang.
    totals = await groupedJournalTotals(companyId, { gte: startDate, lte: endDate });
  }

  const rows = accounts.map((acc: TrialAccount) => {
    const t = totals.get(acc.id) ?? { debit: 0, credit: 0 };
    const net =
      acc.normalBalance === "DEBIT" ? t.debit - t.credit : t.credit - t.debit;
    return {
      id: acc.id,
      code: acc.code,
      name: acc.name,
      category: acc.category,
      normalBalance: acc.normalBalance,
      isCashBank: acc.isCashBank,
      debitTotal: t.debit,
      creditTotal: t.credit,
      endingBalance: net,
      trialDebit: acc.normalBalance === "DEBIT" ? Math.max(net, 0) : Math.max(-net, 0),
      trialCredit: acc.normalBalance === "CREDIT" ? Math.max(net, 0) : Math.max(-net, 0),
    };
  });

  const sumTrialDebit = rows.reduce((s: number, r: (typeof rows)[number]) => s + r.trialDebit, 0);
  const sumTrialCredit = rows.reduce((s: number, r: (typeof rows)[number]) => s + r.trialCredit, 0);

  return { rows, sumTrialDebit, sumTrialCredit };
}

/**
 * Fetch only cash/bank accounts and compute their posted balances via SQL aggregation,
 * avoiding a full trial-balance scan of all journal lines.
 */
export async function getCashBankAccountsWithBalance(companyId: string) {
  await ensureD1Indexes().catch(() => undefined);
  type CashAccount = { id: string; code: string; name: string; normalBalance: string };
  const accounts = (await prisma.account.findMany({
    where: { companyId, isCashBank: true },
    select: { id: true, code: true, name: true, normalBalance: true },
    orderBy: { code: "asc" },
  })) as unknown as CashAccount[];

  if (accounts.length === 0) return [];

  const accountIds = accounts.map((a: CashAccount) => a.id);
  const totals =
    (await totalsWithSnapshot(companyId, currentMonthCutoff(), undefined, accountIds)) ??
    (await groupedJournalTotals(companyId, {}, accountIds));

  return accounts.map((acc: CashAccount) => {
    const t = totals.get(acc.id) ?? { debit: 0, credit: 0 };
    const balance =
      acc.normalBalance === "DEBIT" ? t.debit - t.credit : t.credit - t.debit;
    return { id: acc.id, code: acc.code, name: acc.name, balance };
  });
}
