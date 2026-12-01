import { getCloudflareContext } from "@opennextjs/cloudflare";

export interface D1PreparedStatement {
  bind: (...values: unknown[]) => D1PreparedStatement;
}

export interface D1BatchDatabase {
  prepare: (sql: string) => D1PreparedStatement;
  batch: (statements: D1PreparedStatement[]) => Promise<Array<{ success?: boolean; error?: string }>>;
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
