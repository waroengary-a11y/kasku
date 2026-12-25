import { prisma } from "@/lib/prisma";
import { getProductImagesBucket } from "@/lib/product-images";
import { validateAttachment } from "@/lib/payment-extras";
import { EMPTY_META, type DocumentMeta } from "@/lib/document-meta-core";

export type { DocumentMeta } from "@/lib/document-meta-core";

// Meta dokumen Tagihan Penjualan/Pembelian/Biaya pola Kledo yang
// belum punya kolom di tabel utama: Email kontak, Gudang,
// Salesperson, Attachment, Tag Peritem. Tabel
// runtime document_meta (CREATE TABLE IF NOT EXISTS), satu baris
// per dokumen. Referensi/Tag dokumen tetap di kolom runtime
// document-extras existing.

export type MetaDocType = "SALES_INVOICE" | "PURCHASE_INVOICE" | "EXPENSE";

export const META_SLUG: Record<string, MetaDocType> = {
  penjualan: "SALES_INVOICE",
  pembelian: "PURCHASE_INVOICE",
  biaya: "EXPENSE",
};

let ensurePromise: Promise<void> | null = null;

export function ensureDocumentMetaTable(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = prisma
      .$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "document_meta" (
          "companyId" TEXT NOT NULL,
          "docType" TEXT NOT NULL,
          "docId" TEXT NOT NULL,
          "email" TEXT,
          "warehouseId" TEXT,
          "warehouseName" TEXT,
          "salespersonId" TEXT,
          "salespersonName" TEXT,
          "shippingAddress" TEXT,
          "shippingCourier" TEXT,
          "attachmentKey" TEXT,
          "attachmentName" TEXT,
          "itemTags" TEXT,
          "updatedAt" TEXT NOT NULL,
          PRIMARY KEY ("docType", "docId")
        )`,
      )
      .then(() => undefined)
      .catch((err: unknown) => {
        ensurePromise = null;
        throw err;
      });
  }
  return ensurePromise as Promise<void>;
}

type MetaRow = Record<string, unknown>;

function mapMeta(row: MetaRow | undefined): DocumentMeta {
  if (!row) return { ...EMPTY_META };
  let itemTags: string[] = [];
  try {
    const parsed = JSON.parse(String(row.itemTags || "[]"));
    if (Array.isArray(parsed)) itemTags = parsed.map((t) => String(t ?? ""));
  } catch {
    itemTags = [];
  }
  return {
    email: (row.email as string) ?? null,
    warehouseId: (row.warehouseId as string) ?? null,
    warehouseName: (row.warehouseName as string) ?? null,
    salespersonId: (row.salespersonId as string) ?? null,
    salespersonName: (row.salespersonName as string) ?? null,
    shippingAddress: (row.shippingAddress as string) ?? null,
    shippingCourier: (row.shippingCourier as string) ?? null,
    attachmentName: (row.attachmentName as string) ?? null,
    itemTags,
  };
}

// GET nol tulisan: tabel belum ada berarti meta kosong.
export async function getDocumentMeta(
  companyId: string,
  docType: MetaDocType,
  docId: string,
): Promise<DocumentMeta> {
  try {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT "email","warehouseId","warehouseName","salespersonId","salespersonName",
              "shippingAddress","shippingCourier","attachmentName","itemTags"
       FROM "document_meta" WHERE "companyId" = ? AND "docType" = ? AND "docId" = ? LIMIT 1`,
      companyId,
      docType,
      docId,
    )) as MetaRow[];
    return mapMeta(rows[0]);
  } catch {
    return { ...EMPTY_META };
  }
}

export async function storeDocumentMeta(
  companyId: string,
  docType: MetaDocType,
  docId: string,
  meta: Partial<DocumentMeta>,
): Promise<void> {
  await ensureDocumentMetaTable();
  const current = await getDocumentMeta(companyId, docType, docId);
  const merged = { ...current, ...meta };
  await prisma.$executeRawUnsafe(
    `INSERT INTO "document_meta"
       ("companyId","docType","docId","email","warehouseId","warehouseName",
        "salespersonId","salespersonName","shippingAddress","shippingCourier",
        "itemTags","updatedAt")
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT ("docType","docId") DO UPDATE SET
       "email" = excluded."email",
       "warehouseId" = excluded."warehouseId",
       "warehouseName" = excluded."warehouseName",
       "salespersonId" = excluded."salespersonId",
       "salespersonName" = excluded."salespersonName",
       "shippingAddress" = excluded."shippingAddress",
       "shippingCourier" = excluded."shippingCourier",
       "itemTags" = excluded."itemTags",
       "updatedAt" = excluded."updatedAt"`,
    companyId,
    docType,
    docId,
    merged.email?.trim() || null,
    merged.warehouseId || null,
    merged.warehouseName || null,
    merged.salespersonId || null,
    merged.salespersonName || null,
    merged.shippingAddress?.trim() || null,
    merged.shippingCourier?.trim() || null,
    JSON.stringify(merged.itemTags ?? []),
    new Date().toISOString(),
  );
}

export async function storeMetaAttachment(
  companyId: string,
  docType: MetaDocType,
  docId: string,
  file: File,
): Promise<{ name: string }> {
  const invalid = validateAttachment(file);
  if (invalid) throw new Error(invalid);
  const bucket = await getProductImagesBucket();
  if (!bucket) {
    throw new Error("Penyimpanan attachment belum tersambung (binding R2 PRODUCT_IMAGES).");
  }
  const safeName = file.name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "attachment";
  const key = `${companyId}/document-attachments/${docType.toLowerCase()}/${crypto.randomUUID()}-${safeName}`;
  await bucket.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type, cacheControl: "private, max-age=300" },
  });
  await ensureDocumentMetaTable();
  await prisma.$executeRawUnsafe(
    `INSERT INTO "document_meta" ("companyId","docType","docId","attachmentKey","attachmentName","updatedAt")
     VALUES (?,?,?,?,?,?)
     ON CONFLICT ("docType","docId") DO UPDATE SET
       "attachmentKey" = excluded."attachmentKey",
       "attachmentName" = excluded."attachmentName",
       "updatedAt" = excluded."updatedAt"`,
    companyId,
    docType,
    docId,
    key,
    file.name,
    new Date().toISOString(),
  );
  return { name: file.name };
}

export async function getMetaAttachment(
  companyId: string,
  docType: MetaDocType,
  docId: string,
): Promise<{ key: string; name: string } | null> {
  try {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT "attachmentKey","attachmentName" FROM "document_meta"
       WHERE "companyId" = ? AND "docType" = ? AND "docId" = ? LIMIT 1`,
      companyId,
      docType,
      docId,
    )) as Array<{ attachmentKey: string | null; attachmentName: string | null }>;
    const row = rows[0];
    if (!row?.attachmentKey) return null;
    return { key: row.attachmentKey, name: row.attachmentName || "attachment" };
  } catch {
    return null;
  }
}

// Opsi Gudang + Salesperson untuk form Tagihan (satu query masing-masing).
export async function getMetaFormOptions(companyId: string) {
  const [warehouses, salespersons] = await Promise.all([
    prisma.warehouse.findMany({
      where: { companyId },
      select: { id: true, code: true, name: true, isDefault: true },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    }),
    prisma.contact.findMany({
      where: { companyId, type: { contains: "employee" } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  return { warehouses, salespersons };
}
