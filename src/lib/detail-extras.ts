import { prisma } from "@/lib/prisma";
import {
  createExpenseDoc,
  createPurchaseBillDoc,
  createSalesInvoiceDoc,
} from "@/lib/document-create";
import { getDocumentExtras } from "@/lib/document-extras";
import { getDocumentMeta, storeDocumentMeta, type MetaDocType } from "@/lib/document-meta";
import { voidManualSalesInvoice, type VoidActor } from "@/lib/pos-void";
import { assertVoidReason } from "@/lib/pos-void-core";

// Detail Tagihan Penjualan/Pembelian/Biaya pola Kledo: overflow
// Jurnal/Audit/Duplikat/Void + log Pantau. Jurnal dibaca dari
// journalEntryId dokumen + pembayaran terkait; audit dari AuditLog
// (aksi Duplikat/Void menulis baris audit). Duplikat membuat dokumen
// baru lewat jalur document-create yang sama (jurnal/stok aturan
// existing), tanggal hari ini, tanpa pembayaran. Void mengikuti
// semantik existing: status dokumen VOID + jurnal VOID.

export type DetailSlug = "penjualan" | "pembelian" | "biaya";

export const SLUG_DOC_TYPE: Record<DetailSlug, MetaDocType> = {
  penjualan: "SALES_INVOICE",
  pembelian: "PURCHASE_INVOICE",
  biaya: "EXPENSE",
};

const AUDIT_TYPE: Record<DetailSlug, string> = {
  penjualan: "SalesInvoice",
  pembelian: "PurchaseInvoice",
  biaya: "Expense",
};

function jakartaToday(): string {
  return new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function writeDetailAudit(
  companyId: string,
  userId: string | null,
  slug: DetailSlug,
  id: string,
  action: string,
  summary: string,
) {
  try {
    await prisma.auditLog.create({
      data: {
        companyId,
        userId,
        action,
        auditableType: AUDIT_TYPE[slug],
        auditableId: id,
        summary,
      },
    });
  } catch {
    // Audit gagal tidak boleh menggagalkan aksi utamanya.
  }
}

type JournalLineRow = {
  accountId: string;
  debit: unknown;
  credit: unknown;
  description: string | null;
  account: { code: string; name: string };
};

export async function getDetailJournalAudit(
  companyId: string,
  slug: DetailSlug,
  id: string,
) {
  const doc =
    slug === "penjualan"
      ? await prisma.salesInvoice.findFirst({
          where: { id, companyId },
          select: { id: true, journalEntryId: true, createdAt: true, invoiceNo: true },
        })
      : slug === "pembelian"
        ? await prisma.purchaseInvoice.findFirst({
            where: { id, companyId },
            select: { id: true, journalEntryId: true, createdAt: true, billNo: true },
          })
        : await prisma.expense.findFirst({
            where: { id, companyId },
            select: { id: true, journalEntryId: true, createdAt: true, expenseNo: true },
          });
  if (!doc) return null;
  const docNo =
    "invoiceNo" in doc ? doc.invoiceNo : "billNo" in doc ? doc.billNo : doc.expenseNo;

  const allocations = await prisma.paymentAllocation.findMany({
    where: { targetType: SLUG_DOC_TYPE[slug], targetId: id },
    select: { payment: { select: { journalEntryId: true, paymentNo: true } } },
  });
  const journalIds = [
    ...(doc.journalEntryId ? [doc.journalEntryId] : []),
    ...allocations
      .map((a: { payment: { journalEntryId: string | null } }) => a.payment.journalEntryId)
      .filter((x: string | null): x is string => Boolean(x)),
  ];
  const journals = journalIds.length
    ? await prisma.journalEntry.findMany({
        where: { id: { in: [...new Set(journalIds)] }, companyId },
        include: { lines: { include: { account: { select: { code: true, name: true } } } } },
        orderBy: { transDate: "asc" },
      })
    : [];
  const audit = await prisma.auditLog.findMany({
    where: { companyId, auditableType: AUDIT_TYPE[slug], auditableId: id },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return {
    docNo,
    createdAt: doc.createdAt.toISOString(),
    journals: journals.map(
      (j: {
        id: string;
        entryNo: string;
        transDate: Date;
        memo: string;
        status: string;
        lines: JournalLineRow[];
      }) => ({
        id: j.id,
        entryNo: j.entryNo,
        transDate: j.transDate.toISOString(),
        memo: j.memo,
        status: j.status,
        lines: j.lines.map((l) => ({
          accountCode: l.account.code,
          accountName: l.account.name,
          debit: Number(l.debit),
          credit: Number(l.credit),
          description: l.description,
        })),
      }),
    ),
    audit: audit.map(
      (a: { id: string; action: string; summary: string | null; createdAt: Date }) => ({
        id: a.id,
        action: a.action,
        summary: a.summary,
        createdAt: a.createdAt.toISOString(),
      }),
    ),
  };
}

// Data kartu Pantau log untuk bootstrap/SSR detail: satu query audit
// (+ nama pengguna) dan, bila belum ada audit, pembuat dokumen.
// Dibawa props agar halaman detail tidak fetch tambahan saat dibuka.
export async function getDetailPantau(
  companyId: string,
  slug: DetailSlug,
  id: string,
): Promise<import("@/lib/document-detail-core").PantauData> {
  const [doc, audit] = await Promise.all([
    slug === "penjualan"
      ? prisma.salesInvoice.findFirst({
          where: { id, companyId },
          select: { createdById: true, createdAt: true },
        })
      : slug === "pembelian"
        ? prisma.purchaseInvoice.findFirst({
            where: { id, companyId },
            select: { createdById: true, createdAt: true },
          })
        : prisma.expense.findFirst({
            where: { id, companyId },
            select: { createdById: true, createdAt: true },
          }),
    prisma.auditLog.findMany({
      where: { companyId, auditableType: AUDIT_TYPE[slug], auditableId: id },
      orderBy: { createdAt: "desc" },
      take: 50,
      include: { user: { select: { name: true } } },
    }),
  ]);
  const entries = audit.map(
    (a: {
      id: string;
      action: string;
      summary: string | null;
      createdAt: Date;
      user: { name: string } | null;
    }) => ({
      id: a.id,
      action: a.action,
      summary: a.summary,
      userName: a.user?.name ?? null,
      createdAt: a.createdAt.toISOString(),
    }),
  );
  if (entries.length > 0) {
    return {
      lastChangedBy: entries[0].userName,
      lastChangedAt: entries[0].createdAt,
      fromAudit: true,
      entries,
    };
  }
  let creatorName: string | null = null;
  if (doc?.createdById) {
    const creator = await prisma.user.findFirst({
      where: { id: doc.createdById },
      select: { name: true },
    });
    creatorName = creator?.name ?? null;
  }
  return {
    lastChangedBy: creatorName,
    lastChangedAt: doc ? doc.createdAt.toISOString() : null,
    fromAudit: false,
    entries,
  };
}

export async function voidDocument(
  actor: VoidActor,
  slug: DetailSlug,
  id: string,
  reasonInput: unknown,
): Promise<{ docNo: string; alreadyVoided?: boolean }> {
  const reason = assertVoidReason(reasonInput);
  const { companyId, userId } = actor;
  // Penjualan selalu lewat layanan void yang sama dengan APK/Pages:
  // transaksi POS dibalik jurnal+stok+kasnya, tagihan manual Owner.
  if (slug === "penjualan") {
    const result = await voidManualSalesInvoice({ actor, invoiceId: id, reason });
    return { docNo: result.invoiceNo, alreadyVoided: result.alreadyVoided };
  }
  const doc =
    slug === "pembelian"
      ? await prisma.purchaseInvoice.findFirst({ where: { id, companyId } })
      : await prisma.expense.findFirst({ where: { id, companyId } });
  if (!doc) throw new Error("Dokumen tidak ditemukan.");
  if (doc.status === "VOID") throw new Error("Dokumen sudah dibatalkan (VOID).");
  const docNo = "billNo" in doc ? doc.billNo : doc.expenseNo;
  if (doc.journalEntryId) {
    await prisma.journalEntry.update({
      where: { id: doc.journalEntryId },
      data: { status: "VOID" },
    });
  }
  if (slug === "pembelian") {
    await prisma.purchaseInvoice.update({ where: { id }, data: { status: "VOID" } });
  } else {
    await prisma.expense.update({ where: { id }, data: { status: "VOID" } });
  }
  await writeDetailAudit(
    companyId, userId, slug, id, "VOID",
    `${docNo} dibatalkan (VOID) oleh ${actor.name}. Alasan: ${reason}`,
  );
  return { docNo };
}

export async function duplicateDocument(
  companyId: string,
  userId: string,
  slug: DetailSlug,
  id: string,
): Promise<{ id: string; docNo: string }> {
  const today = jakartaToday();
  const extras = await getDocumentExtras(AUDIT_TYPE[slug] as "SalesInvoice" | "PurchaseInvoice" | "Expense", id);
  const meta = await getDocumentMeta(companyId, SLUG_DOC_TYPE[slug], id);
  let created: { id: string; docNo: string };
  let sourceNo: string;

  if (slug === "penjualan") {
    const inv = await prisma.salesInvoice.findFirst({
      where: { id, companyId },
      include: { items: true },
    });
    if (!inv) throw new Error("Tagihan tidak ditemukan.");
    sourceNo = inv.invoiceNo;
    const doc = await createSalesInvoiceDoc(companyId, userId, {
      contactId: inv.contactId,
      transDate: today,
      dueDate: addDays(today, 30),
      notes: inv.notes || undefined,
      reference: extras.reference || undefined,
      tag: extras.tag || undefined,
      warehouseId: meta.warehouseId || undefined,
      items: inv.items.map(
        (it: {
          productId: string | null;
          description: string;
          qty: unknown;
          unitPrice: unknown;
          taxRate: unknown;
        }) => ({
          productId: it.productId,
          description: it.description,
          qty: Number(it.qty),
          unitPrice: Number(it.unitPrice),
          taxRate: Number(it.taxRate),
        }),
      ),
    });
    created = { id: doc.id, docNo: doc.invoiceNo };
  } else if (slug === "pembelian") {
    const bill = await prisma.purchaseInvoice.findFirst({
      where: { id, companyId },
      include: { items: true },
    });
    if (!bill) throw new Error("Tagihan pembelian tidak ditemukan.");
    sourceNo = bill.billNo;
    const doc = await createPurchaseBillDoc(companyId, userId, {
      contactId: bill.contactId,
      transDate: today,
      dueDate: addDays(today, 30),
      reference: extras.reference || undefined,
      tag: extras.tag || undefined,
      items: bill.items.map(
        (it: {
          productId: string | null;
          description: string;
          qty: unknown;
          unitCost: unknown;
          taxRate: unknown;
        }) => ({
          productId: it.productId,
          description: it.description,
          qty: Number(it.qty),
          unitCost: Number(it.unitCost),
          taxRate: Number(it.taxRate),
        }),
      ),
    });
    created = { id: doc.id, docNo: doc.billNo };
  } else {
    const expense = await prisma.expense.findFirst({
      where: { id, companyId },
      include: { items: true },
    });
    if (!expense) throw new Error("Biaya tidak ditemukan.");
    sourceNo = expense.expenseNo;
    const doc = await createExpenseDoc(companyId, userId, {
      contactId: expense.contactId,
      transDate: today,
      dueDate: addDays(today, 30),
      payFromAccountId: null,
      reference: extras.reference || undefined,
      tag: extras.tag || undefined,
      items: expense.items.map(
        (it: { accountId: string; description: string; amount: unknown }) => ({
          accountId: it.accountId,
          description: it.description,
          amount: Number(it.amount),
        }),
      ),
    });
    created = { id: doc.id, docNo: doc.expenseNo };
  }

  await storeDocumentMeta(companyId, SLUG_DOC_TYPE[slug], created.id, {
    email: meta.email,
    warehouseId: meta.warehouseId,
    warehouseName: meta.warehouseName,
    salespersonId: meta.salespersonId,
    salespersonName: meta.salespersonName,
    itemTags: meta.itemTags,
  });
  await writeDetailAudit(
    companyId,
    userId,
    slug,
    id,
    "DUPLICATE",
    `${sourceNo} diduplikat menjadi ${created.docNo}.`,
  );
  await writeDetailAudit(
    companyId,
    userId,
    slug,
    created.id,
    "CREATE",
    `${created.docNo} dibuat dari duplikat ${sourceNo}.`,
  );
  return created;
}
