import { prisma } from "@/lib/prisma";
import { getProductImagesBucket } from "@/lib/product-images";
import { formatPaymentNo } from "@/lib/payment-core";

// Field pembayaran ala Kledo yang belum ada di skema Prisma
// (Referensi, Tag, Pemotongan, Attachment): kolom runtime di tabel
// Payment, pola sama CashTransfer.createdById — tanpa migrasi
// manual. Attachment disimpan di bucket R2 existing
// (PRODUCT_IMAGES) dengan prefix payment-attachments/.

export interface PaymentExtras {
  reference: string | null;
  tag: string | null;
  deductionAmount: number;
  deductionAccountId: string | null;
  attachmentKey: string | null;
  attachmentName: string | null;
}

const EXTRA_COLUMNS: Array<[string, string]> = [
  ["reference", "TEXT"],
  ["tag", "TEXT"],
  ["deductionAmount", "REAL NOT NULL DEFAULT 0"],
  ["deductionAccountId", "TEXT"],
  ["attachmentKey", "TEXT"],
  ["attachmentName", "TEXT"],
];

let ensurePromise: Promise<void> | null = null;

export function ensurePaymentExtraColumns(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const cols = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
        `PRAGMA table_info("Payment")`
      );
      const names = new Set(cols.map((c: { name: string }) => c.name));
      if (names.size === 0) return;
      for (const [name, type] of EXTRA_COLUMNS) {
        if (!names.has(name)) {
          await prisma.$executeRawUnsafe(
            `ALTER TABLE "Payment" ADD COLUMN "${name}" ${type}`
          );
        }
      }
    })().catch((error) => {
      ensurePromise = null;
      throw error;
    });
  }
  return ensurePromise;
}

export interface ParsedPaymentRequest {
  cashAccountId: string;
  paymentDate: string;
  amount: number;
  method: string;
  reference: string;
  tag: string;
  deductionAmount: number;
  deductionAccountId: string;
  attachment: File | null;
}

/** Terima JSON (klien lama/APK) atau multipart (form + attachment). */
export async function parsePaymentRequest(req: Request): Promise<ParsedPaymentRequest> {
  const contentType = req.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("attachment");
    return {
      cashAccountId: String(form.get("cashAccountId") || ""),
      paymentDate: String(form.get("paymentDate") || ""),
      amount: Number(form.get("amount") || 0),
      method: String(form.get("method") || "Transfer Bank"),
      reference: String(form.get("reference") || "").trim(),
      tag: String(form.get("tag") || "").trim(),
      deductionAmount: Number(form.get("deductionAmount") || 0),
      deductionAccountId: String(form.get("deductionAccountId") || ""),
      attachment: file instanceof File && file.size > 0 ? file : null,
    };
  }
  const body = await req.json().catch(() => ({}));
  return {
    cashAccountId: String(body.cashAccountId || ""),
    paymentDate: String(body.paymentDate || ""),
    amount: Number(body.amount || 0),
    method: String(body.method || "Transfer Bank"),
    reference: String(body.reference || "").trim(),
    tag: String(body.tag || "").trim(),
    deductionAmount: Number(body.deductionAmount || 0),
    deductionAccountId: String(body.deductionAccountId || ""),
    attachment: null,
  };
}

const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const ATTACHMENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

export function validateAttachment(file: File): string | null {
  if (file.size === 0 || file.size > MAX_ATTACHMENT_BYTES) {
    return "Ukuran attachment harus antara 1 byte dan 5 MB.";
  }
  if (!ATTACHMENT_TYPES.has(file.type)) {
    return "Format attachment yang didukung: JPG, PNG, WebP, dan PDF.";
  }
  return null;
}

export async function uploadPaymentAttachment(
  companyId: string,
  file: File
): Promise<{ key: string; name: string }> {
  const bucket = await getProductImagesBucket();
  if (!bucket) {
    throw new Error("Penyimpanan attachment belum tersambung (binding R2 PRODUCT_IMAGES).");
  }
  const safeName = file.name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "attachment";
  const key = `${companyId}/payment-attachments/${crypto.randomUUID()}-${safeName}`;
  await bucket.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type, cacheControl: "private, max-age=300" },
  });
  return { key, name: file.name };
}

export async function deletePaymentAttachment(key: string): Promise<void> {
  const bucket = await getProductImagesBucket().catch(() => null);
  if (bucket) await bucket.delete(key).catch(() => undefined);
}

export async function storePaymentExtras(
  paymentId: string,
  extras: PaymentExtras
): Promise<void> {
  await ensurePaymentExtraColumns();
  await prisma.$executeRawUnsafe(
    `UPDATE "Payment" SET "reference" = ?, "tag" = ?, "deductionAmount" = ?,
       "deductionAccountId" = ?, "attachmentKey" = ?, "attachmentName" = ?
     WHERE "id" = ?`,
    extras.reference || null,
    extras.tag || null,
    extras.deductionAmount || 0,
    extras.deductionAccountId || null,
    extras.attachmentKey || null,
    extras.attachmentName || null,
    paymentId
  );
}

/** Baca field ekstra per payment; kolom belum ada = kosong (GET nol tulisan). */
export async function getPaymentExtrasMap(
  paymentIds: string[]
): Promise<Map<string, PaymentExtras>> {
  const map = new Map<string, PaymentExtras>();
  if (paymentIds.length === 0) return map;
  try {
    const placeholders = paymentIds.map(() => "?").join(",");
    const rows = await prisma.$queryRawUnsafe<
      Array<{
        id: string;
        reference: string | null;
        tag: string | null;
        deductionAmount: number | null;
        deductionAccountId: string | null;
        attachmentKey: string | null;
        attachmentName: string | null;
      }>
    >(
      `SELECT "id", "reference", "tag", "deductionAmount", "deductionAccountId",
              "attachmentKey", "attachmentName"
       FROM "Payment" WHERE "id" IN (${placeholders})`,
      ...paymentIds
    );
    for (const row of rows) {
      map.set(row.id, {
        reference: row.reference,
        tag: row.tag,
        deductionAmount: Number(row.deductionAmount) || 0,
        deductionAccountId: row.deductionAccountId,
        attachmentKey: row.attachmentKey,
        attachmentName: row.attachmentName,
      });
    }
  } catch {
    // Kolom runtime belum dibuat (belum ada pembayaran baru): kosong.
  }
  return map;
}

export async function getPaymentTags(companyId: string): Promise<string[]> {
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ tag: string }>>(
      `SELECT DISTINCT "tag" AS tag FROM "Payment"
       WHERE "companyId" = ? AND "tag" IS NOT NULL AND "tag" <> ''
       ORDER BY "tag" ASC LIMIT 100`,
      companyId
    );
    return rows.map((r: { tag: string }) => r.tag);
  } catch {
    return [];
  }
}

/** Pratinjau nomor pembayaran berikutnya (urutan PAY), tanpa menulis. */
export async function previewNextPaymentNo(companyId: string): Promise<string> {
  const seq = await prisma.numberSequence.findUnique({
    where: { companyId_docType: { companyId, docType: "PAY" } },
    select: { prefix: true, nextNumber: true, padding: true },
  });
  return formatPaymentNo(seq);
}

/**
 * Akun tujuan pemotongan: penjualan = beban/aset (potongan harga,
 * piutang pajak), pembelian = kewajiban/pendapatan (utang pajak,
 * pendapatan lain). Satu query, terurut kode.
 */
export async function getDeductionAccounts(
  companyId: string,
  direction: "IN" | "OUT"
): Promise<Array<{ id: string; code: string; name: string }>> {
  return prisma.account.findMany({
    where: {
      companyId,
      category: { in: direction === "IN" ? ["expense", "asset"] : ["liability", "revenue"] },
      isCashBank: false,
    },
    select: { id: true, code: true, name: true },
    orderBy: { code: "asc" },
  });
}
