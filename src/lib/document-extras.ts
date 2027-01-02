import { prisma } from "@/lib/prisma";

// Referensi + Tag dokumen (Tagihan Penjualan/Pembelian/Biaya) pola
// Kledo. Kolom runtime seperti payment-extras: dibuat sekali via
// PRAGMA + ALTER TABLE, tanpa migrasi manual. GET tidak menulis:
// kolom belum ada berarti extras kosong.

export type DocumentTable = "SalesInvoice" | "PurchaseInvoice" | "Expense";

export interface DocumentExtras {
  reference: string | null;
  tag: string | null;
}

const ensured = new Set<DocumentTable>();

async function tableColumns(table: DocumentTable): Promise<Set<string>> {
  const cols = (await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    `PRAGMA table_info("${table}")`,
  )) as Array<{ name: string }>;
  return new Set(cols.map((c: { name: string }) => c.name));
}

async function ensureDocumentExtras(table: DocumentTable): Promise<void> {
  if (ensured.has(table)) return;
  const existing = await tableColumns(table);
  for (const column of ["reference", "tag"]) {
    if (!existing.has(column)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" ADD COLUMN "${column}" TEXT`);
    }
  }
  ensured.add(table);
}

export async function storeDocumentExtras(
  table: DocumentTable,
  id: string,
  extras: { reference?: string | null; tag?: string | null },
): Promise<void> {
  if (extras.reference === undefined && extras.tag === undefined) return;
  await ensureDocumentExtras(table);
  await prisma.$executeRawUnsafe(
    `UPDATE "${table}" SET "reference" = ?, "tag" = ? WHERE "id" = ?`,
    extras.reference?.trim() || null,
    extras.tag?.trim() || null,
    id,
  );
}

export async function getDocumentExtrasMap(
  table: DocumentTable,
  ids: string[],
): Promise<Map<string, DocumentExtras>> {
  const map = new Map<string, DocumentExtras>();
  if (ids.length === 0) return map;
  const existing = await tableColumns(table);
  if (!existing.has("reference") || !existing.has("tag")) return map;
  // D1 membatasi jumlah parameter terikat per query; potong 50 ID
  // supaya daftar 100 dokumen tidak menabrak batas itu.
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const placeholders = chunk.map(() => "?").join(",");
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT "id", "reference", "tag" FROM "${table}" WHERE "id" IN (${placeholders})`,
      ...chunk,
    )) as Array<{ id: string; reference: string | null; tag: string | null }>;
    for (const row of rows) map.set(row.id, { reference: row.reference, tag: row.tag });
  }
  return map;
}

export async function getDocumentExtras(
  table: DocumentTable,
  id: string,
): Promise<DocumentExtras> {
  const map = await getDocumentExtrasMap(table, [id]);
  return map.get(id) ?? { reference: null, tag: null };
}

export async function getDocumentTags(table: DocumentTable, companyId: string): Promise<string[]> {
  const existing = await tableColumns(table);
  if (!existing.has("tag")) return [];
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT DISTINCT "tag" AS tag FROM "${table}" WHERE "companyId" = ? AND "tag" IS NOT NULL AND "tag" != '' ORDER BY "tag" ASC LIMIT 50`,
    companyId,
  )) as Array<{ tag: string }>;
  return rows.map((r: { tag: string }) => r.tag);
}
