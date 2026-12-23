// Kas & Bank: log mutasi jurnal lengkap + setoran kasir ke owner.
//
// Hemat D1:
// - Mutasi dipaginasi keyset (transDate, createdAt, journalLine id)
//   50/halaman, BUKAN offset dan BUKAN memuat semua journalLines.
// - Saldo sekarang per akun dari getCashBankAccountsWithBalance
//   (snapshot + delta bulan berjalan di accounting.ts).
// - Saldo berjalan dihitung mundur dari saldo sekarang; cursor
//   membawa saldo awal halaman berikut per akun yang sudah muncul,
//   jadi halaman dalam tidak memindai ulang mutasi yang lebih baru.
//   Pengecualian: akun yang BARU pertama muncul di halaman cursor
//   (mode semua akun) butuh satu aggregate "mutasi lebih baru dari
//   cursor" untuk akun itu — rows read sebanding mutasi akun
//   tersebut yang lebih baru dari cursor, sekali per akun per sesi
//   paging.
// - Tabel cash_deposits + kolom CashTransfer.createdBy dibuat
//   runtime (pola self_orders/push_tokens), akses raw SQL supaya
//   tidak tergantung prisma generate untuk field baru.

import { prisma } from "@/lib/prisma";
import { createBalancedJournal, formatIDR, getCashBankAccountsWithBalance, getNextDocNumber } from "@/lib/accounting";
import { hasPagePermission } from "@/lib/permissions";
import { notifyCashDeposit } from "@/lib/push-notifications";
import {
  amountInOut,
  canConfirmDeposit,
  computeRunningBalances,
  decodeCursor,
  depositAgeDays,
  EMPTY_MOVEMENT_SUMMARY,
  encodeCursor,
  endOfRangeBalance,
  isValidDateOnly,
  jakartaRangeBounds,
  pickFromAccount,
  pickOwnerAccount,
  sourceLabel,
  summarizeMovementAggregates,
  type AccountMovementAggregate,
  type CashAccountLite,
  type MovementSummary,
} from "@/lib/cash-bank-core";

export class CashBankError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface CashBankSession {
  userId: string;
  companyId: string;
  name: string;
  roleName: string;
  permissions: string;
}

export function isOwnerSession(session: { roleName: string }): boolean {
  return session.roleName === "Owner";
}

export function canAccessCashBank(session: { roleName: string; permissions: string }): boolean {
  return isOwnerSession(session) || hasPagePermission(session.permissions, "cashBank");
}

// Format sama persis serialisasi DateTime adapter Prisma D1.
function isoText(date: Date): string {
  return date.toISOString().replace("Z", "+00:00");
}

function rawDate(value: unknown): { raw: string; iso: string } {
  if (value instanceof Date) return { raw: isoText(value), iso: value.toISOString() };
  if (typeof value === "number") {
    const d = new Date(value);
    return { raw: String(value), iso: d.toISOString() };
  }
  const raw = String(value ?? "");
  const parsed = new Date(raw);
  return { raw, iso: Number.isNaN(parsed.getTime()) ? raw : parsed.toISOString() };
}

// ------------------------------------------------------------
// Runtime DDL: kolom pembuat transfer + tabel setoran
// ------------------------------------------------------------

let ensurePromise: Promise<void> | null = null;

export function ensureCashBankTables(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const cols = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
        `PRAGMA table_info("CashTransfer")`
      );
      const names = new Set(cols.map((c: { name: string }) => c.name));
      if (names.size > 0 && !names.has("createdById")) {
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "CashTransfer" ADD COLUMN "createdById" TEXT`
        );
      }
      if (names.size > 0 && !names.has("createdByName")) {
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "CashTransfer" ADD COLUMN "createdByName" TEXT`
        );
      }
      await prisma.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "cash_deposits" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "companyId" TEXT NOT NULL,
          "cashierId" TEXT NOT NULL,
          "cashierName" TEXT NOT NULL,
          "fromAccountId" TEXT NOT NULL,
          "fromAccountName" TEXT NOT NULL,
          "toAccountId" TEXT NOT NULL,
          "toAccountName" TEXT NOT NULL,
          "amount" REAL NOT NULL,
          "status" TEXT NOT NULL DEFAULT 'MENUNGGU',
          "note" TEXT,
          "shiftId" TEXT,
          "clientMutationId" TEXT,
          "createdAt" TEXT NOT NULL,
          "confirmedById" TEXT,
          "confirmedByName" TEXT,
          "confirmedAt" TEXT,
          "rejectReason" TEXT,
          "cashTransferId" TEXT
        )`
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "cash_deposits_companyId_status_createdAt_idx"
         ON "cash_deposits"("companyId", "status", "createdAt")`
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "cash_deposits_companyId_cashierId_createdAt_idx"
         ON "cash_deposits"("companyId", "cashierId", "createdAt")`
      );
      // Idempotensi setor dari APK/web: NULL boleh banyak di SQLite.
      await prisma.$executeRawUnsafe(
        `CREATE UNIQUE INDEX IF NOT EXISTS "cash_deposits_companyId_clientMutationId_idx"
         ON "cash_deposits"("companyId", "clientMutationId")`
      );
    })().catch((err: unknown) => {
      // Cooldown 60 dtk pola self-order/push: DDL gagal tidak
      // diulang tiap request.
      setTimeout(() => { ensurePromise = null; }, 60_000);
      throw err;
    });
  }
  return ensurePromise;
}

// ------------------------------------------------------------
// CashTransfer raw (kolom createdBy belum tentu dikenal client
// Prisma yang ter-generate di build lama)
// ------------------------------------------------------------

export async function insertCashTransfer(input: {
  companyId: string;
  docNo: string;
  type: string;
  fromAccountId: string | null;
  toAccountId: string | null;
  transDate: Date;
  amount: number;
  memo: string | null;
  journalEntryId: string | null;
  createdById: string | null;
  createdByName: string | null;
}): Promise<string> {
  await ensureCashBankTables();
  const id = crypto.randomUUID();
  await prisma.$executeRawUnsafe(
    `INSERT INTO "CashTransfer"
       ("id", "companyId", "docNo", "type", "fromAccountId", "toAccountId",
        "transDate", "amount", "memo", "journalEntryId", "isDemoData",
        "createdAt", "createdById", "createdByName")
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    id,
    input.companyId,
    input.docNo,
    input.type,
    input.fromAccountId,
    input.toAccountId,
    isoText(input.transDate),
    input.amount,
    input.memo,
    input.journalEntryId,
    isoText(new Date()),
    input.createdById,
    input.createdByName
  );
  return id;
}

// ------------------------------------------------------------
// Log mutasi
// ------------------------------------------------------------

interface MovementRowRaw {
  id: string;
  journalEntryId: string;
  accountId: string;
  debit: number;
  credit: number;
  description: string | null;
  entryNo: string;
  transDate: unknown;
  createdAt: unknown;
  memo: string;
  sourceType: string;
  accountName: string;
  accountCode: string;
  normalBalance: string;
}

export async function getCashBankMovements(
  companyId: string,
  opts: {
    accountId?: string | null;
    cursor?: string | null;
    limit?: number;
    from?: string | null;
    to?: string | null;
  }
) {
  await ensureCashBankTables();
  const limit = Math.min(50, Math.max(1, Math.floor(opts.limit ?? 50) || 50));
  const from = opts.from?.trim() || null;
  const to = opts.to?.trim() || null;
  if ((from && !isValidDateOnly(from)) || (to && !isValidDateOnly(to))) {
    throw new CashBankError(400, "Format tanggal tidak valid. Gunakan YYYY-MM-DD.");
  }
  if (from && to && from > to) {
    throw new CashBankError(400, "Tanggal Dari tidak boleh sesudah tanggal Sampai.");
  }
  const { startText, endExclusiveText } = jakartaRangeBounds({ from, to });
  const cursor = decodeCursor(opts.cursor);
  if (cursor && ((cursor.from ?? null) !== from || (cursor.to ?? null) !== to)) {
    throw new CashBankError(400, "Filter tanggal berubah. Muat ulang riwayat dari awal.");
  }
  const accountId =
    opts.accountId && opts.accountId !== "all" ? opts.accountId : null;

  const [accounts, pendingRows] = await Promise.all([
    getCashBankAccountsWithBalance(companyId) as Promise<
      Array<{ id: string; code: string; name: string; balance: number }>
    >,
    prisma.$queryRawUnsafe<Array<{ count: number }>>(
      `SELECT COUNT(*) AS "count" FROM "cash_deposits"
       WHERE "companyId" = ? AND "status" = 'MENUNGGU'`,
      companyId
    ),
  ]);
  const pendingDepositsCount = Number(pendingRows[0]?.count ?? 0);
  const balanceByAccount = new Map<string, number>(
    accounts.map((a: { id: string; balance: number }) => [a.id, a.balance])
  );

  // Akun di luar kas/bank perusahaan ini: kosong, jangan bocorkan.
  if (accountId && !balanceByAccount.has(accountId)) {
    return {
      movements: [],
      nextCursor: null,
      accounts: accounts.map((a: { id: string; code: string; name: string; balance: number }) => ({ ...a, endBalance: a.balance })),
      summary: { ...EMPTY_MOVEMENT_SUMMARY },
      pendingDepositsCount,
      range: { from, to },
    };
  }

  const params: unknown[] = [companyId];
  let sql = `
    SELECT jl."id" AS "id", jl."journalEntryId" AS "journalEntryId",
           jl."accountId" AS "accountId",
           CAST(jl."debit" AS REAL) AS "debit",
           CAST(jl."credit" AS REAL) AS "credit",
           jl."description" AS "description",
           je."entryNo" AS "entryNo", je."transDate" AS "transDate",
           je."createdAt" AS "createdAt", je."memo" AS "memo",
           je."sourceType" AS "sourceType",
           a."name" AS "accountName", a."code" AS "accountCode",
           a."normalBalance" AS "normalBalance"
    FROM "JournalLine" jl
    JOIN "JournalEntry" je ON je."id" = jl."journalEntryId"
    JOIN "Account" a ON a."id" = jl."accountId"
    WHERE je."companyId" = ? AND je."status" = 'POSTED' AND a."isCashBank" = 1`;
  if (accountId) {
    sql += ` AND jl."accountId" = ?`;
    params.push(accountId);
  }
  if (startText) {
    sql += ` AND je."transDate" >= ?`;
    params.push(startText);
  }
  if (endExclusiveText) {
    sql += ` AND je."transDate" < ?`;
    params.push(endExclusiveText);
  }
  if (cursor) {
    sql += ` AND (je."transDate" < ?
      OR (je."transDate" = ? AND je."createdAt" < ?)
      OR (je."transDate" = ? AND je."createdAt" = ? AND jl."id" < ?))`;
    params.push(
      cursor.transDate,
      cursor.transDate, cursor.createdAt,
      cursor.transDate, cursor.createdAt, cursor.id
    );
  }
  sql += ` ORDER BY je."transDate" DESC, je."createdAt" DESC, jl."id" DESC LIMIT ?`;
  params.push(limit + 1);

  // Halaman pertama: daftar 50 + SATU aggregate summary terfilter
  // (GROUP BY akun, rentang+akun sama persis dengan daftar) + SATU
  // aggregate net sesudah akhir rentang untuk saldo akhir rentang
  // SEMUA akun kas/bank (kartu akun lain tidak menyesatkan).
  // Halaman cursor: summary null + endBalance null, klien mempertahankan
  // total halaman pertama — tidak hitung ulang, hemat D1.
  // Rows read halaman pertama filter Hari Ini: <=51 baris daftar +
  // baris jurnal hari ini (aggregate summary) + baris future-date
  // sesudah hari ini (biasanya 0). Filter Semua: aggregate summary
  // membaca semua baris jurnal kas/bank all-time — itu sebabnya
  // preset dekat jauh lebih hemat; klien meng-cache hasilnya.
  const summaryParams: unknown[] = [companyId];
  let summarySql = `
    SELECT jl."accountId" AS "accountId",
           COALESCE(SUM(CASE WHEN a."normalBalance" = 'CREDIT'
             THEN CAST(jl."credit" AS REAL) ELSE CAST(jl."debit" AS REAL) END), 0) AS "totalIn",
           COALESCE(SUM(CASE WHEN a."normalBalance" = 'CREDIT'
             THEN CAST(jl."debit" AS REAL) ELSE CAST(jl."credit" AS REAL) END), 0) AS "totalOut",
           COUNT(*) AS "count"
    FROM "JournalLine" jl
    JOIN "JournalEntry" je ON je."id" = jl."journalEntryId"
    JOIN "Account" a ON a."id" = jl."accountId"
    WHERE je."companyId" = ? AND je."status" = 'POSTED' AND a."isCashBank" = 1`;
  if (accountId) {
    summarySql += ` AND jl."accountId" = ?`;
    summaryParams.push(accountId);
  }
  if (startText) {
    summarySql += ` AND je."transDate" >= ?`;
    summaryParams.push(startText);
  }
  if (endExclusiveText) {
    summarySql += ` AND je."transDate" < ?`;
    summaryParams.push(endExclusiveText);
  }
  summarySql += ` GROUP BY jl."accountId"`;

  const allAccountIds = accounts.map((a: { id: string }) => a.id);
  const [rows, summaryAgg, netAfterAgg] = await Promise.all([
    prisma.$queryRawUnsafe(sql, ...params) as Promise<MovementRowRaw[]>,
    cursor
      ? Promise.resolve(null)
      : (prisma.$queryRawUnsafe(summarySql, ...summaryParams) as Promise<
          AccountMovementAggregate[]
        >),
    !cursor && endExclusiveText && allAccountIds.length > 0
      ? (prisma.$queryRawUnsafe(
          `SELECT jl."accountId" AS "accountId",
                  COALESCE(SUM(CASE WHEN a."normalBalance" = 'CREDIT'
                    THEN CAST(jl."credit" AS REAL) - CAST(jl."debit" AS REAL)
                    ELSE CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) END), 0) AS "net"
           FROM "JournalLine" jl
           JOIN "JournalEntry" je ON je."id" = jl."journalEntryId"
           JOIN "Account" a ON a."id" = jl."accountId"
           WHERE je."companyId" = ? AND je."status" = 'POSTED'
             AND jl."accountId" IN (${allAccountIds.map(() => "?").join(", ")})
             AND je."transDate" >= ?
           GROUP BY jl."accountId"`,
          companyId, ...allAccountIds, endExclusiveText
        ) as Promise<Array<{ accountId: string; net: number }>>)
      : Promise.resolve(null),
  ]);
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  const summary: MovementSummary | null = summaryAgg
    ? summarizeMovementAggregates(
        summaryAgg.map((r) => ({
          accountId: r.accountId,
          totalIn: Number(r.totalIn) || 0,
          totalOut: Number(r.totalOut) || 0,
          count: Number(r.count) || 0,
        })),
        accountId
      )
    : null;

  // Saldo akhir rentang per akun; tanpa batas atas (Semua) = saldo
  // sekarang. Halaman cursor: null (klien pakai halaman pertama).
  const netAfterByAccount = new Map(
    (netAfterAgg ?? []).map((r) => [r.accountId, Number(r.net) || 0])
  );
  const endBalanceByAccount = new Map<string, number | null>(
    accounts.map((a: { id: string; balance: number }) => [
      a.id,
      cursor
        ? null
        : endExclusiveText
          ? endOfRangeBalance(a.balance, netAfterByAccount.get(a.id) ?? 0)
          : a.balance,
    ])
  );
  const accountsOut = accounts.map((a: { id: string; code: string; name: string; balance: number }) => ({
    ...a,
    endBalance: endBalanceByAccount.get(a.id) ?? null,
  }));

  // Saldo awal akun yang belum ada di cursor.
  const startBalances: Record<string, number> = { ...(cursor?.balances ?? {}) };
  const missingAccounts = [...new Set(page.map((r) => r.accountId))].filter(
    (id) => !(id in startBalances)
  );
  for (const id of missingAccounts) {
    const current = balanceByAccount.get(id) ?? 0;
    if (!cursor) {
      startBalances[id] = endBalanceByAccount.get(id) ?? current;
    } else {
      // Akun baru muncul di halaman dalam: saldo sekarang dikurangi
      // net mutasi akun ini yang lebih baru dari cursor.
      const agg = (await prisma.$queryRawUnsafe(
        `SELECT COALESCE(SUM(CASE WHEN a."normalBalance" = 'CREDIT'
                THEN CAST(jl."credit" AS REAL) - CAST(jl."debit" AS REAL)
                ELSE CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) END), 0) AS "net"
         FROM "JournalLine" jl
         JOIN "JournalEntry" je ON je."id" = jl."journalEntryId"
         JOIN "Account" a ON a."id" = jl."accountId"
         WHERE je."companyId" = ? AND je."status" = 'POSTED' AND jl."accountId" = ?
           AND (je."transDate" > ?
             OR (je."transDate" = ? AND je."createdAt" > ?)
             OR (je."transDate" = ? AND je."createdAt" = ? AND jl."id" > ?))`,
        companyId, id,
        cursor.transDate,
        cursor.transDate, cursor.createdAt,
        cursor.transDate, cursor.createdAt, cursor.id
      )) as Array<{ net: number }>;
      startBalances[id] = current - Number(agg[0]?.net ?? 0);
    }
  }

  const { running, nextStartBalances } = computeRunningBalances(
    page.map((r) => ({
      accountId: r.accountId,
      normalBalance: r.normalBalance,
      debit: Number(r.debit) || 0,
      credit: Number(r.credit) || 0,
    })),
    startBalances,
    (id) => balanceByAccount.get(id) ?? 0
  );

  // Pembuat + nomor dokumen transfer hanya untuk baris TRANSFER
  // halaman ini (maks 50 id), tanpa menggandakan baris mutasi.
  const transferJournalIds = [
    ...new Set(page.filter((r) => r.sourceType === "TRANSFER").map((r) => r.journalEntryId)),
  ];
  const transferByJournal = new Map<string, { docNo: string; createdByName: string | null }>();
  if (transferJournalIds.length > 0) {
    const placeholders = transferJournalIds.map(() => "?").join(", ");
    const transfers = (await prisma.$queryRawUnsafe(
      `SELECT "journalEntryId", "docNo", "createdByName" FROM "CashTransfer"
       WHERE "companyId" = ? AND "journalEntryId" IN (${placeholders})`,
      companyId,
      ...transferJournalIds
    )) as Array<{ journalEntryId: string; docNo: string; createdByName: string | null }>;
    for (const t of transfers) {
      if (!transferByJournal.has(t.journalEntryId)) {
        transferByJournal.set(t.journalEntryId, {
          docNo: t.docNo,
          createdByName: t.createdByName ?? null,
        });
      }
    }
  }

  const movements = page.map((r, i) => {
    const debit = Number(r.debit) || 0;
    const credit = Number(r.credit) || 0;
    const { amountIn, amountOut } = amountInOut(r.normalBalance, debit, credit);
    const transfer = transferByJournal.get(r.journalEntryId);
    return {
      id: r.id,
      journalEntryId: r.journalEntryId,
      entryNo: r.entryNo,
      transDate: rawDate(r.transDate).iso,
      createdAt: rawDate(r.createdAt).iso,
      accountId: r.accountId,
      accountName: r.accountName,
      accountCode: r.accountCode,
      memo: r.memo,
      description: r.description ?? null,
      sourceType: r.sourceType,
      sourceLabel: sourceLabel(r.sourceType),
      amountIn,
      amountOut,
      runningBalance: running[i],
      createdByName: transfer?.createdByName ?? null,
      docNo: transfer?.docNo ?? null,
    };
  });

  let nextCursor: string | null = null;
  if (hasMore && page.length > 0) {
    const last = page[page.length - 1];
    nextCursor = encodeCursor({
      transDate: rawDate(last.transDate).raw,
      createdAt: rawDate(last.createdAt).raw,
      id: last.id,
      balances: nextStartBalances,
      from,
      to,
    });
  }

  return {
    movements,
    nextCursor,
    accounts: accountsOut,
    summary,
    pendingDepositsCount,
    range: { from, to },
  };
}

// ------------------------------------------------------------
// Data halaman /kas-bank + detail (accounts + saldo saja;
// mutasi diambil client dari endpoint movements)
// ------------------------------------------------------------

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agt", "Sep", "Okt", "Nov", "Des"];

export async function getCashBankPageData(companyId: string) {
  type Acc = {
    id: string; code: string; name: string; category: string;
    isCashBank: boolean; normalBalance: string;
  };
  const [all, balances] = await Promise.all([
    prisma.account.findMany({
      where: { companyId },
      select: { id: true, code: true, name: true, category: true, isCashBank: true, normalBalance: true },
      orderBy: { code: "asc" },
    }) as unknown as Promise<Acc[]>,
    getCashBankAccountsWithBalance(companyId),
  ]);
  const balanceById = new Map<string, number>(balances.map((b: { id: string; balance: number }) => [b.id, b.balance]));
  const cash = all.filter((a) => a.isCashBank);

  // Seri 6 bulan dari aggregate net per bulan (range transDate
  // jendela 6 bulan + masa depan), dihitung mundur dari saldo
  // sekarang — tanpa memuat journalLines.
  const now = new Date();
  const months: Array<{ ym: string; label: string }> = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    months.push({
      ym: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`,
      label: MONTH_NAMES[d.getUTCMonth()],
    });
  }
  const netByAccountMonth = new Map<string, number>();
  if (cash.length > 0) {
    const windowStart = isoText(
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1))
    );
    const placeholders = cash.map(() => "?").join(", ");
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT jl."accountId" AS "accountId",
              substr(je."transDate", 1, 7) AS "ym",
              SUM(CASE WHEN a."normalBalance" = 'CREDIT'
                    THEN CAST(jl."credit" AS REAL) - CAST(jl."debit" AS REAL)
                    ELSE CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) END) AS "net"
       FROM "JournalLine" jl
       JOIN "JournalEntry" je ON je."id" = jl."journalEntryId"
       JOIN "Account" a ON a."id" = jl."accountId"
       WHERE je."companyId" = ? AND je."status" = 'POSTED'
         AND jl."accountId" IN (${placeholders})
         AND je."transDate" >= ?
       GROUP BY jl."accountId", substr(je."transDate", 1, 7)`,
      companyId,
      ...cash.map((a) => a.id),
      windowStart
    )) as Array<{ accountId: string; ym: string; net: number }>;
    for (const r of rows) netByAccountMonth.set(`${r.accountId}|${r.ym}`, Number(r.net) || 0);
  }
  const currentYm = months[months.length - 1].ym;

  const cashAccounts = cash.map((acc) => {
    const balance = balanceById.get(acc.id) ?? 0;
    // Net sesudah bulan berjalan (jurnal future-date) dikeluarkan
    // dari ujung seri supaya seri berakhir di saldo akhir bulan ini.
    let futureNet = 0;
    for (const [key, net] of netByAccountMonth) {
      const [accountId, ym] = key.split("|");
      if (accountId === acc.id && ym > currentYm) futureNet += net;
    }
    let endBalance = balance - futureNet;
    const seriesRev: Array<{ label: string; value: number }> = [];
    for (let i = months.length - 1; i >= 0; i--) {
      seriesRev.push({ label: months[i].label, value: endBalance });
      endBalance -= netByAccountMonth.get(`${acc.id}|${months[i].ym}`) ?? 0;
    }
    return {
      id: acc.id,
      code: acc.code,
      name: acc.name,
      category: acc.category,
      balance,
      series: seriesRev.reverse(),
    };
  });

  return {
    cashAccounts,
    allAccounts: all.map((a) => ({ id: a.id, code: a.code, name: a.name })),
  };
}

export async function getCashAccountDetailData(companyId: string, accountId: string) {
  type Acc = {
    id: string; code: string; name: string; category: string;
    isCashBank: boolean; normalBalance: string;
  };
  const [account, all, balances] = await Promise.all([
    prisma.account.findFirst({
      where: { id: accountId, companyId },
      select: { id: true, code: true, name: true, category: true, isCashBank: true, normalBalance: true },
    }) as unknown as Promise<Acc | null>,
    prisma.account.findMany({
      where: { companyId },
      select: { id: true, code: true, name: true, category: true, isCashBank: true, normalBalance: true },
      orderBy: { code: "asc" },
    }) as unknown as Promise<Acc[]>,
    getCashBankAccountsWithBalance(companyId),
  ]);
  if (!account) return null;

  const now = new Date();
  const monthStart = isoText(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  const nextMonthStart = isoText(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
  const agg = (await prisma.$queryRawUnsafe(
    `SELECT
       COALESCE(SUM(CASE WHEN a."normalBalance" = 'CREDIT'
         THEN CAST(jl."credit" AS REAL) ELSE CAST(jl."debit" AS REAL) END), 0) AS "totalIn",
       COALESCE(SUM(CASE WHEN a."normalBalance" = 'CREDIT'
         THEN CAST(jl."debit" AS REAL) ELSE CAST(jl."credit" AS REAL) END), 0) AS "totalOut"
     FROM "JournalLine" jl
     JOIN "JournalEntry" je ON je."id" = jl."journalEntryId"
     JOIN "Account" a ON a."id" = jl."accountId"
     WHERE jl."accountId" = ? AND je."companyId" = ? AND je."status" = 'POSTED'
       AND je."transDate" >= ? AND je."transDate" < ?`,
    accountId, companyId, monthStart, nextMonthStart
  )) as Array<{ totalIn: number; totalOut: number }>;
  const totalInMonth = Number(agg[0]?.totalIn ?? 0);
  const totalOutMonth = Number(agg[0]?.totalOut ?? 0);

  let balance: number | undefined = balances.find((b: { id: string; balance: number }) => b.id === accountId)?.balance;
  if (balance === undefined) {
    // Akun bukan kas/bank (detail lama bisa dibuka): aggregate
    // all-time akun itu saja.
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT COALESCE(SUM(CASE WHEN a."normalBalance" = 'CREDIT'
          THEN CAST(jl."credit" AS REAL) - CAST(jl."debit" AS REAL)
          ELSE CAST(jl."debit" AS REAL) - CAST(jl."credit" AS REAL) END), 0) AS "net"
       FROM "JournalLine" jl
       JOIN "JournalEntry" je ON je."id" = jl."journalEntryId"
       JOIN "Account" a ON a."id" = jl."accountId"
       WHERE jl."accountId" = ? AND je."companyId" = ? AND je."status" = 'POSTED'`,
      accountId, companyId
    )) as Array<{ net: number }>;
    balance = Number(rows[0]?.net ?? 0);
  }

  return {
    account: { id: account.id, code: account.code, name: account.name },
    cashAccounts: all
      .filter((a) => a.isCashBank)
      .map((a) => ({ id: a.id, code: a.code, name: a.name })),
    allAccounts: all.map((a) => ({ id: a.id, code: a.code, name: a.name })),
    summary: {
      balance,
      totalInMonth,
      totalOutMonth,
      netMonth: totalInMonth - totalOutMonth,
    },
  };
}

// ------------------------------------------------------------
// Setoran kasir -> owner
// ------------------------------------------------------------

interface DepositRow {
  id: string;
  companyId: string;
  cashierId: string;
  cashierName: string;
  fromAccountId: string;
  fromAccountName: string;
  toAccountId: string;
  toAccountName: string;
  amount: number;
  status: string;
  note: string | null;
  shiftId: string | null;
  clientMutationId: string | null;
  createdAt: string;
  confirmedById: string | null;
  confirmedByName: string | null;
  confirmedAt: string | null;
  rejectReason: string | null;
  cashTransferId: string | null;
}

const DEPOSIT_COLUMNS = `"id", "companyId", "cashierId", "cashierName",
  "fromAccountId", "fromAccountName", "toAccountId", "toAccountName",
  CAST("amount" AS REAL) AS "amount", "status", "note", "shiftId",
  "clientMutationId", "createdAt", "confirmedById", "confirmedByName",
  "confirmedAt", "rejectReason", "cashTransferId"`;

export function serializeDeposit(row: DepositRow) {
  return {
    id: row.id,
    cashierId: row.cashierId,
    cashierName: row.cashierName,
    fromAccountId: row.fromAccountId,
    fromAccountName: row.fromAccountName,
    toAccountId: row.toAccountId,
    toAccountName: row.toAccountName,
    amount: Number(row.amount) || 0,
    status: row.status,
    note: row.note ?? null,
    shiftId: row.shiftId ?? null,
    createdAt: rawDate(row.createdAt).iso,
    confirmedByName: row.confirmedByName ?? null,
    confirmedAt: row.confirmedAt ? rawDate(row.confirmedAt).iso : null,
    rejectReason: row.rejectReason ?? null,
    ageDays: depositAgeDays(row.createdAt),
  };
}

async function getDepositById(companyId: string, id: string): Promise<DepositRow | null> {
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT ${DEPOSIT_COLUMNS} FROM "cash_deposits"
     WHERE "companyId" = ? AND "id" = ? LIMIT 1`,
    companyId, id
  )) as DepositRow[];
  return rows[0] ?? null;
}

export interface DepositContext {
  accounts: CashAccountLite[];
  fromAccount: (CashAccountLite & { balance: number }) | null;
  toAccount: CashAccountLite | null;
  shiftId: string | null;
  balanceById: Map<string, number>;
}

/**
 * Tentukan akun asal/tujuan setor kasir: tujuan = akun "Kas Tunai
 * Owner"/"Owner"; asal = akun kas shift aktif kasir, else shift
 * terakhirnya, else mapping default_cash, else akun kas pertama
 * bukan owner.
 */
export async function resolveDepositContext(
  companyId: string,
  cashierId: string
): Promise<DepositContext> {
  type ShiftLite = { id: string; cashAccountId: string };
  const [accounts, balances, openShift, latestShift, mapping] = await Promise.all([
    prisma.account.findMany({
      where: { companyId, isCashBank: true },
      select: { id: true, code: true, name: true },
      orderBy: { code: "asc" },
    }) as unknown as Promise<CashAccountLite[]>,
    getCashBankAccountsWithBalance(companyId),
    prisma.cashierShift.findFirst({
      where: { companyId, cashierId, status: "OPEN" },
      select: { id: true, cashAccountId: true },
      orderBy: { openedAt: "desc" },
    }) as unknown as Promise<ShiftLite | null>,
    prisma.cashierShift.findFirst({
      where: { companyId, cashierId },
      select: { id: true, cashAccountId: true },
      orderBy: { openedAt: "desc" },
    }) as unknown as Promise<ShiftLite | null>,
    prisma.accountMapping
      .findUnique({
        where: { companyId_mappingKey: { companyId, mappingKey: "default_cash" } },
        select: { accountId: true },
      })
      .catch(() => null) as unknown as Promise<{ accountId: string } | null>,
  ]);
  const balanceById = new Map<string, number>(balances.map((b: { id: string; balance: number }) => [b.id, b.balance]));
  const toAccount = pickOwnerAccount(accounts);
  const from = pickFromAccount(
    accounts,
    [openShift?.cashAccountId, latestShift?.cashAccountId, mapping?.accountId],
    toAccount?.id ?? ""
  );
  return {
    accounts,
    fromAccount: from ? { ...from, balance: balanceById.get(from.id) ?? 0 } : null,
    toAccount,
    shiftId: openShift?.id ?? latestShift?.id ?? null,
    balanceById,
  };
}

export async function listCashDeposits(session: CashBankSession) {
  await ensureCashBankTables();
  const owner = isOwnerSession(session);

  const deposits = (await prisma.$queryRawUnsafe(
    owner
      ? `SELECT ${DEPOSIT_COLUMNS} FROM "cash_deposits"
         WHERE "companyId" = ? ORDER BY "createdAt" DESC LIMIT 100`
      : `SELECT ${DEPOSIT_COLUMNS} FROM "cash_deposits"
         WHERE "companyId" = ? AND "cashierId" = ?
         ORDER BY "createdAt" DESC LIMIT 100`,
    ...(owner ? [session.companyId] : [session.companyId, session.userId])
  )) as DepositRow[];

  // Ringkasan MENUNGGU dari aggregate (bukan dari 100 baris di atas):
  // owner melihat semua kasir, kasir hanya dirinya.
  const pending = (await prisma.$queryRawUnsafe(
    owner
      ? `SELECT "cashierId", "cashierName",
                COALESCE(SUM(CAST("amount" AS REAL)), 0) AS "pendingTotal",
                COUNT(*) AS "pendingCount"
         FROM "cash_deposits"
         WHERE "companyId" = ? AND "status" = 'MENUNGGU'
         GROUP BY "cashierId", "cashierName"
         ORDER BY "pendingTotal" DESC`
      : `SELECT "cashierId", "cashierName",
                COALESCE(SUM(CAST("amount" AS REAL)), 0) AS "pendingTotal",
                COUNT(*) AS "pendingCount"
         FROM "cash_deposits"
         WHERE "companyId" = ? AND "cashierId" = ? AND "status" = 'MENUNGGU'
         GROUP BY "cashierId", "cashierName"`,
    ...(owner ? [session.companyId] : [session.companyId, session.userId])
  )) as Array<{
    cashierId: string; cashierName: string;
    pendingTotal: number; pendingCount: number;
  }>;
  const byCashier = pending.map((p) => ({
    cashierId: p.cashierId,
    cashierName: p.cashierName,
    pendingTotal: Number(p.pendingTotal) || 0,
    pendingCount: Number(p.pendingCount) || 0,
  }));
  const summary = {
    pendingTotal: byCashier.reduce((s, p) => s + p.pendingTotal, 0),
    pendingCount: byCashier.reduce((s, p) => s + p.pendingCount, 0),
    byCashier,
  };

  let context: {
    fromAccount: { id: string; name: string; balance: number } | null;
    toAccount: { id: string; name: string } | null;
    pendingTotalSaya: number;
  } = { fromAccount: null, toAccount: null, pendingTotalSaya: 0 };
  if (!owner) {
    const ctx = await resolveDepositContext(session.companyId, session.userId);
    context = {
      fromAccount: ctx.fromAccount
        ? { id: ctx.fromAccount.id, name: ctx.fromAccount.name, balance: ctx.fromAccount.balance }
        : null,
      toAccount: ctx.toAccount ? { id: ctx.toAccount.id, name: ctx.toAccount.name } : null,
      pendingTotalSaya: summary.pendingTotal,
    };
  }

  return { deposits: deposits.map(serializeDeposit), summary, context };
}

export async function createCashDeposit(
  session: CashBankSession,
  input: { amount: number; note?: string | null; clientMutationId?: string | null }
) {
  await ensureCashBankTables();
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isInteger(amount)) {
    throw new CashBankError(400, "Jumlah setor wajib bilangan bulat lebih dari 0.");
  }
  const clientMutationId = input.clientMutationId?.trim() || null;

  if (clientMutationId) {
    const existing = (await prisma.$queryRawUnsafe(
      `SELECT ${DEPOSIT_COLUMNS} FROM "cash_deposits"
       WHERE "companyId" = ? AND "clientMutationId" = ? LIMIT 1`,
      session.companyId, clientMutationId
    )) as DepositRow[];
    if (existing[0]) return { deposit: serializeDeposit(existing[0]), existed: true };
  }

  const ctx = await resolveDepositContext(session.companyId, session.userId);
  if (!ctx.toAccount) {
    throw new CashBankError(
      400,
      "Akun Kas Tunai Owner belum ada. Minta owner membuat akun kas bernama Kas Tunai Owner dulu."
    );
  }
  if (!ctx.fromAccount) {
    throw new CashBankError(
      400,
      "Akun kas asal tidak ditemukan. Buka shift dulu atau minta owner memeriksa akun kas."
    );
  }
  if (ctx.fromAccount.id === ctx.toAccount.id) {
    throw new CashBankError(400, "Akun kas asal sama dengan akun Kas Tunai Owner.");
  }
  if (amount > ctx.fromAccount.balance) {
    throw new CashBankError(
      400,
      `Saldo ${ctx.fromAccount.name} hanya ${formatIDR(ctx.fromAccount.balance)}, tidak cukup untuk setor ${formatIDR(amount)}.`
    );
  }

  const id = crypto.randomUUID();
  const now = new Date();
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "cash_deposits"
         ("id", "companyId", "cashierId", "cashierName", "fromAccountId",
          "fromAccountName", "toAccountId", "toAccountName", "amount",
          "status", "note", "shiftId", "clientMutationId", "createdAt")
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'MENUNGGU', ?, ?, ?, ?)`,
      id,
      session.companyId,
      session.userId,
      session.name,
      ctx.fromAccount.id,
      ctx.fromAccount.name,
      ctx.toAccount.id,
      ctx.toAccount.name,
      amount,
      input.note?.trim() || null,
      ctx.shiftId,
      clientMutationId,
      isoText(now)
    );
  } catch (err) {
    // Balapan idempotensi: clientMutationId yang sama menang duluan.
    if (clientMutationId) {
      const existing = (await prisma.$queryRawUnsafe(
        `SELECT ${DEPOSIT_COLUMNS} FROM "cash_deposits"
         WHERE "companyId" = ? AND "clientMutationId" = ? LIMIT 1`,
        session.companyId, clientMutationId
      )) as DepositRow[];
      if (existing[0]) return { deposit: serializeDeposit(existing[0]), existed: true };
    }
    throw err;
  }

  const row = await getDepositById(session.companyId, id);
  // Push ke owner saja; gagal push tidak menggagalkan setor.
  await notifyCashDeposit({
    companyId: session.companyId,
    depositId: id,
    cashierName: session.name,
    amount,
    fromAccountName: ctx.fromAccount.name,
  }).catch((err: unknown) => console.error("[cash-deposit] push gagal", err));

  return { deposit: serializeDeposit(row!), existed: false };
}

export async function confirmCashDeposit(
  session: CashBankSession,
  depositId: string,
  action: "accept" | "reject",
  reason?: string | null
) {
  await ensureCashBankTables();
  const deposit = await getDepositById(session.companyId, depositId);
  if (!deposit) throw new CashBankError(404, "Setoran tidak ditemukan.");
  if (!canConfirmDeposit(deposit.status)) {
    throw new CashBankError(409, `Setoran sudah ${deposit.status.toLowerCase()}, tidak bisa diubah lagi.`);
  }
  const now = new Date();

  if (action === "reject") {
    const changed = await prisma.$executeRawUnsafe(
      `UPDATE "cash_deposits"
       SET "status" = 'DITOLAK', "confirmedById" = ?, "confirmedByName" = ?,
           "confirmedAt" = ?, "rejectReason" = ?
       WHERE "id" = ? AND "companyId" = ? AND "status" = 'MENUNGGU'`,
      session.userId, session.name, isoText(now),
      reason?.trim() || null, depositId, session.companyId
    );
    if (Number(changed) === 0) {
      throw new CashBankError(409, "Setoran sudah diproses, tidak bisa ditolak lagi.");
    }
    const row = await getDepositById(session.companyId, depositId);
    return { deposit: serializeDeposit(row!) };
  }

  // Accept: saldo asal dicek saat terima (uang belum pindah selama
  // MENUNGGU, jadi saldo bisa berubah sejak setor dibuat).
  const balances = await getCashBankAccountsWithBalance(session.companyId);
  const fromBalance: number | undefined = balances.find((b: { id: string; balance: number }) => b.id === deposit.fromAccountId)?.balance;
  if (fromBalance === undefined) {
    throw new CashBankError(400, `Akun asal ${deposit.fromAccountName} sudah tidak ada.`);
  }
  const amount = Number(deposit.amount) || 0;
  if (amount > fromBalance) {
    throw new CashBankError(
      400,
      `Saldo ${deposit.fromAccountName} hanya ${formatIDR(fromBalance)}, tidak cukup untuk menerima setor ${formatIDR(amount)}. Setoran tetap menunggu.`
    );
  }

  // Klaim kondisional DULU (D1 tidak menyediakan transaksi
  // multi-statement lewat jalur ini): hanya satu accept yang
  // memenangkan UPDATE MENUNGGU -> DITERIMA, yang lain 409 dan
  // tidak membuat jurnal. Bila jurnal/transfer gagal sesudah
  // klaim, status dikembalikan MENUNGGU supaya bisa dicoba lagi.
  const claimed = await prisma.$executeRawUnsafe(
    `UPDATE "cash_deposits"
     SET "status" = 'DITERIMA', "confirmedById" = ?, "confirmedByName" = ?,
         "confirmedAt" = ?, "rejectReason" = NULL
     WHERE "id" = ? AND "companyId" = ? AND "status" = 'MENUNGGU'`,
    session.userId, session.name, isoText(now), depositId, session.companyId
  );
  if (Number(claimed) === 0) {
    throw new CashBankError(409, "Setoran sudah diproses, tidak bisa diterima lagi.");
  }

  let journalId: string | null = null;
  try {
    const memo = `Setor ke Owner oleh ${deposit.cashierName}`;
    const journal = await createBalancedJournal({
      companyId: session.companyId,
      transDate: now,
      memo,
      sourceType: "TRANSFER",
      lines: [
        { accountId: deposit.toAccountId, debit: amount, credit: 0, description: memo },
        { accountId: deposit.fromAccountId, debit: 0, credit: amount, description: memo },
      ],
    });
    journalId = journal.id;
    const docNo = await getNextDocNumber(session.companyId, "TRF");
    const transferId = await insertCashTransfer({
      companyId: session.companyId,
      docNo,
      type: "TRANSFER",
      fromAccountId: deposit.fromAccountId,
      toAccountId: deposit.toAccountId,
      transDate: now,
      amount,
      memo,
      journalEntryId: journal.id,
      createdById: deposit.cashierId,
      createdByName: deposit.cashierName,
    });
    await prisma.$executeRawUnsafe(
      `UPDATE "cash_deposits" SET "cashTransferId" = ?
       WHERE "id" = ? AND "companyId" = ?`,
      transferId, depositId, session.companyId
    );
  } catch (err) {
    // Jurnal yatim dibersihkan best-effort, klaim dilepas.
    if (journalId) {
      await prisma.journalEntry
        .delete({ where: { id: journalId } })
        .catch(() => undefined);
    }
    await prisma.$executeRawUnsafe(
      `UPDATE "cash_deposits"
       SET "status" = 'MENUNGGU', "confirmedById" = NULL,
           "confirmedByName" = NULL, "confirmedAt" = NULL,
           "cashTransferId" = NULL
       WHERE "id" = ? AND "companyId" = ? AND "status" = 'DITERIMA'
         AND "cashTransferId" IS NULL`,
      depositId, session.companyId
    ).catch(() => undefined);
    throw new CashBankError(
      500,
      err instanceof Error ? err.message : "Gagal menerima setoran, coba lagi."
    );
  }

  const row = await getDepositById(session.companyId, depositId);
  return { deposit: serializeDeposit(row!) };
}
