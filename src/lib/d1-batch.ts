import { getCloudflareContext } from "@opennextjs/cloudflare";

export interface D1PreparedStatement {
  bind: (...values: unknown[]) => D1PreparedStatement;
  first: <T = Record<string, unknown>>() => Promise<T | null>;
  run: () => Promise<D1StatementResult>;
}

export interface D1StatementResult {
  success?: boolean;
  error?: string;
  meta?: { changes?: number };
}

export interface D1BatchDatabase {
  prepare: (sql: string) => D1PreparedStatement;
  batch: (statements: D1PreparedStatement[]) => Promise<Array<D1StatementResult & { results?: Record<string, unknown>[] }>>;
}

export function getD1Database(): D1BatchDatabase | null {
  try {
    const context = getCloudflareContext();
    const db = (context?.env as { DB?: D1BatchDatabase } | undefined)?.DB;
    return db ?? null;
  } catch {
    return null;
  }
}

export function prepareD1Statement(
  db: D1BatchDatabase,
  sql: string,
  values: unknown[] = [],
) {
  return db.prepare(sql).bind(...values);
}

export async function executeD1Statement(
  db: D1BatchDatabase,
  sql: string,
  values: unknown[],
  errorMessage: string,
) {
  const result = await prepareD1Statement(db, sql, values).run();
  if (result.success === false) {
    throw new Error(result.error || errorMessage);
  }
  return result;
}

// Batas parameter berlaku per pernyataan SQL. Sisakan ruang untuk
// filter perusahaan, gudang dan parameter yang ditambahkan Prisma.
export async function readIdChunks<T>(ids: readonly string[], read: (part: string[]) => Promise<T[]>) {
  const unique = [...new Set(ids)];
  const rows: T[] = [];
  for (let i = 0; i < unique.length; i += 80) {
    rows.push(...await read(unique.slice(i, i + 80)));
  }
  return rows;
}

function reserveNumber(db: D1BatchDatabase, companyId: string, docType: string) {
  return prepareD1Statement(
    db,
    `INSERT INTO "NumberSequence" ("id","companyId","docType","prefix","nextNumber","padding") VALUES (?,?,?,?,2,4) ON CONFLICT ("companyId","docType") DO UPDATE SET "nextNumber"="nextNumber"+1 RETURNING "prefix","nextNumber","padding"`,
    [crypto.randomUUID(), companyId, docType, `${docType}-`],
  );
}

function formatNumber(sequence: Record<string, unknown> | null | undefined, docType: string) {
  if (!sequence || typeof sequence.prefix !== "string" ||
      !Number.isSafeInteger(sequence.nextNumber) || !Number.isSafeInteger(sequence.padding)) {
    throw new Error(`Gagal membuat nomor dokumen ${docType}.`);
  }
  return sequence.prefix + String(Number(sequence.nextNumber) - 1).padStart(Number(sequence.padding), "0");
}

export async function getNextD1DocNumber(db: D1BatchDatabase, companyId: string, docType: string) {
  return formatNumber(await reserveNumber(db, companyId, docType).first(), docType);
}

export async function executeD1Batch(
  db: D1BatchDatabase,
  statements: D1PreparedStatement[],
  errorMessage: string,
) {
  const results = await db.batch(statements);
  if (results.some((result) => result.success === false)) {
    throw new Error(errorMessage);
  }
}
