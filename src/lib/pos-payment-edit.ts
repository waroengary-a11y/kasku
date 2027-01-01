import { prisma } from "@/lib/prisma";
import { getNextDocNumber } from "@/lib/accounting";
import {
  executeD1Batch,
  getD1Database,
  getNextD1DocNumber,
  prepareD1Statement,
} from "@/lib/d1-batch";
import { getOwnActiveShift } from "@/lib/pos-shift";
import { isBalanced, PosVoidError } from "@/lib/pos-void-core";
import {
  assertCanEditPosPayment,
  assertPaymentEditReason,
  describePaymentLegs,
  paymentEditEligibility,
  paymentEditJournalLines,
  samePaymentLegs,
  validatePaymentLegs,
  type PaymentLeg,
} from "@/lib/pos-payment-edit-core";
import type { VoidActor } from "@/lib/pos-void";

// Edit pembayaran transaksi POS offline: metode/akun kaki pembayaran
// diganti, total wajib sama. Satu jurnal reklasifikasi seimbang
// (kredit akun lama = pembayaran lama dibalik, debit akun baru =
// pembayaran baru dicatat), baris Payment diganti kaki baru,
// PosTransaction.paymentMethod/akun diperbarui, AuditLog mencatat
// siapa/kapan/alasan lama→baru. Penjualan, HPP, dan stok TIDAK
// berubah. Semua tulisan satu batch D1 / satu transaksi Prisma lokal.

interface SqlStatement {
  sql: string;
  values: unknown[];
}

async function executeStatements(statements: SqlStatement[]): Promise<void> {
  const db = getD1Database();
  if (db) {
    await executeD1Batch(
      db,
      statements.map((s) => prepareD1Statement(db, s.sql, s.values)),
      "Gagal mengedit pembayaran. Tidak ada data yang diubah.",
    );
    return;
  }
  await prisma.$transaction(async (tx: { $executeRawUnsafe: (sql: string, ...values: unknown[]) => Promise<unknown> }) => {
    for (const s of statements) {
      await tx.$executeRawUnsafe(s.sql, ...s.values);
    }
  });
}

async function nextDocNo(companyId: string, docType: string): Promise<string> {
  const db = getD1Database();
  return db ? getNextD1DocNumber(db, companyId, docType) : getNextDocNumber(companyId, docType);
}

async function loadTransaction(actor: VoidActor, transactionId: string) {
  const tx = await prisma.posTransaction.findFirst({
    where: { id: transactionId, companyId: actor.companyId },
    include: {
      invoice: {
        select: {
          id: true, invoiceNo: true, status: true, grandTotal: true,
          paidAmount: true, contactId: true, notes: true,
        },
      },
    },
  });
  if (!tx) throw new PosVoidError("Transaksi tidak ditemukan.", 404);
  const voidAudit = await prisma.auditLog.findFirst({
    where: { companyId: actor.companyId, auditableType: "PosTransaction", auditableId: tx.id, action: "VOID" },
    select: { id: true },
  });
  if (voidAudit || tx.invoice?.status === "VOID") {
    throw new PosVoidError("Transaksi sudah dibatalkan, pembayarannya tidak bisa diedit.", 409);
  }
  const activeShift = actor.isOwner ? null : await getOwnActiveShift(actor.companyId, actor.userId);
  return { tx, activeShift };
}

async function currentLegs(
  companyId: string,
  tx: { invoiceId: string | null; paymentMethod: string; cashAccountId: string | null; cashAccountName: string | null; grandTotal: unknown },
): Promise<{ legs: PaymentLeg[]; paymentIds: string[]; contactId: string | null }> {
  if (tx.invoiceId) {
    const allocations = await prisma.paymentAllocation.findMany({
      where: { targetType: "SALES_INVOICE", targetId: tx.invoiceId },
      select: {
        allocatedAmount: true,
        payment: {
          select: { id: true, method: true, amount: true, cashAccountId: true, contactId: true, direction: true },
        },
      },
    });
    const rows = allocations.filter((a: { payment: { direction: string } }) => a.payment.direction === "IN");
    if (rows.length > 0) {
      const accountIds = [...new Set(rows.map((r: { payment: { cashAccountId: string } }) => r.payment.cashAccountId))];
      const accounts = await prisma.account.findMany({
        where: { id: { in: accountIds }, companyId },
        select: { id: true, name: true },
      });
      const nameById = new Map<string, string>(accounts.map((a: { id: string; name: string }) => [a.id, a.name]));
      return {
        legs: rows.map((r: { allocatedAmount: unknown; payment: { method: string; cashAccountId: string } }) => ({
          method: r.payment.method,
          amount: Math.round(Number(r.allocatedAmount)),
          cashAccountId: r.payment.cashAccountId,
          cashAccountName: nameById.get(r.payment.cashAccountId) ?? null,
        })),
        paymentIds: rows.map((r: { payment: { id: string } }) => r.payment.id),
        contactId: rows[0]?.payment.contactId ?? null,
      };
    }
  }
  // Transaksi lama tanpa baris Payment: kaki tunggal dari kolom transaksi.
  if (tx.cashAccountId) {
    return {
      legs: [{
        method: tx.paymentMethod,
        amount: Math.round(Number(tx.grandTotal)),
        cashAccountId: tx.cashAccountId,
        cashAccountName: tx.cashAccountName,
      }],
      paymentIds: [],
      contactId: null,
    };
  }
  throw new PosVoidError("Data pembayaran transaksi ini tidak lengkap, tidak bisa diedit.", 409);
}

/** Data form Edit Pembayaran: kaki sekarang + daftar akun kas/bank +
 * keputusan server boleh/tidak beserta alasannya. */
export async function getPosPaymentEditData(input: { actor: VoidActor; transactionId: string }) {
  const { actor } = input;
  const { tx, activeShift } = await loadTransaction(actor, input.transactionId);
  const eligibility = paymentEditEligibility({
    actor,
    transaction: tx,
    activeShiftId: activeShift?.status === "OPEN" ? activeShift.id : null,
  });
  const [{ legs }, accounts] = await Promise.all([
    currentLegs(actor.companyId, tx),
    prisma.account.findMany({
      where: { companyId: actor.companyId, isCashBank: true },
      select: { id: true, code: true, name: true },
      orderBy: { code: "asc" },
    }),
  ]);
  return {
    transactionNo: tx.transactionNo,
    channelId: tx.channelId,
    channelName: tx.channelName,
    grandTotal: Math.round(Number(tx.grandTotal)),
    payments: legs,
    accounts,
    shiftCashAccountId: activeShift?.status === "OPEN" ? activeShift.cashAccountId : null,
    ...eligibility,
  };
}

export async function editPosPayment(input: {
  actor: VoidActor;
  transactionId: string;
  reason: unknown;
  payments: unknown;
}): Promise<{
  transactionNo: string;
  grandTotal: number;
  oldPayments: PaymentLeg[];
  newPayments: PaymentLeg[];
  paymentMethod: string;
}> {
  const reason = assertPaymentEditReason(input.reason);
  const { actor } = input;
  const { tx, activeShift } = await loadTransaction(actor, input.transactionId);
  assertCanEditPosPayment({
    actor,
    transaction: tx,
    activeShiftId: activeShift?.status === "OPEN" ? activeShift.id : null,
  });
  if (!tx.invoiceId || !tx.invoice) {
    throw new PosVoidError("Transaksi ini tidak punya invoice, pembayarannya tidak bisa diedit.", 409);
  }
  const grandTotal = Math.round(Number(tx.grandTotal));
  const newLegsRaw = validatePaymentLegs(input.payments, grandTotal);

  // Kasir: kaki Tunai wajib akun kas shift aktifnya, sama seperti
  // checkout — supaya uang laci shift tetap tepat.
  if (!actor.isOwner) {
    const tunai = newLegsRaw.find((l) => l.method === "Tunai");
    if (tunai && activeShift && tunai.cashAccountId !== activeShift.cashAccountId) {
      throw new PosVoidError(
        `Pembayaran Tunai kasir harus masuk akun kas shift aktif (${activeShift.cashAccountName}).`,
        403,
      );
    }
  }

  const accountRows = await prisma.account.findMany({
    where: {
      id: { in: [...new Set(newLegsRaw.map((l) => l.cashAccountId))] },
      companyId: actor.companyId,
      isCashBank: true,
    },
    select: { id: true, name: true },
  });
  const accountName = new Map<string, string>(accountRows.map((a: { id: string; name: string }) => [a.id, a.name]));
  for (const leg of newLegsRaw) {
    if (!accountName.has(leg.cashAccountId)) {
      throw new PosVoidError("Akun kas/bank yang dipilih tidak valid.", 400);
    }
  }
  const newLegs: PaymentLeg[] = newLegsRaw.map((l) => ({ ...l, cashAccountName: accountName.get(l.cashAccountId) ?? null }));

  const { legs: oldLegs, paymentIds, contactId } = await currentLegs(actor.companyId, tx);
  const oldTotal = oldLegs.reduce((sum, l) => sum + Math.round(l.amount), 0);
  if (oldTotal !== grandTotal) {
    throw new PosVoidError(
      "Total pembayaran tercatat tidak sama dengan total transaksi. Koreksi harus dilakukan Owner di detail tagihan.",
      409,
    );
  }
  if (samePaymentLegs(oldLegs, newLegs)) {
    throw new PosVoidError("Tidak ada perubahan pembayaran.", 400);
  }

  const company = await prisma.company.findUnique({
    where: { id: actor.companyId },
    select: { lockDate: true },
  });
  const now = new Date();
  if (company?.lockDate && now <= company.lockDate) {
    throw new PosVoidError("Tanggal edit berada pada periode yang sudah dikunci (Lock Date).", 409);
  }
  const nowIso = now.toISOString();
  const oldDesc = describePaymentLegs(oldLegs);
  const newDesc = describePaymentLegs(newLegs);
  const paymentMethod = newLegs.map((l) => l.method).join(" + ");
  const headLeg = newLegs.find((l) => l.method === "Tunai") ?? newLegs[0];

  const journalId = crypto.randomUUID();
  const lines = paymentEditJournalLines({
    transactionNo: tx.transactionNo,
    oldLegs,
    newLegs,
    contactId: contactId ?? tx.invoice.contactId,
  });
  if (!isBalanced(lines)) throw new PosVoidError("Jurnal edit pembayaran tidak seimbang.", 500);

  const statements: SqlStatement[] = [
    {
      sql: `INSERT INTO "AuditLog" ("id","companyId","userId","action","auditableType","auditableId","summary","createdAt") VALUES (?,?,?,'UPDATE','PosTransaction',?,?,?)`,
      values: [
        `pos-payedit-${crypto.randomUUID()}`,
        actor.companyId,
        actor.userId,
        tx.id,
        `Pembayaran ${tx.transactionNo} diedit oleh ${actor.name}: ${oldDesc} → ${newDesc}. Alasan: ${reason}`,
        nowIso,
      ],
    },
    {
      sql: `INSERT INTO "JournalEntry" ("id","companyId","entryNo","transDate","memo","sourceType","sourceId","status","isDemoData","createdAt","updatedAt") VALUES (?,?,?,?,?,'SALE_PAYMENT_EDIT',?,'POSTED',0,?,?)`,
      values: [
        journalId,
        actor.companyId,
        await nextDocNo(actor.companyId, "JRN"),
        nowIso,
        `Edit pembayaran ${tx.transactionNo}: ${oldDesc} → ${newDesc}. Alasan: ${reason}`,
        tx.id,
        nowIso,
        nowIso,
      ],
    },
    ...lines.map((line) => ({
      sql: `INSERT INTO "JournalLine" ("id","journalEntryId","accountId","contactId","debit","credit","description") VALUES (?,?,?,?,?,?,?)`,
      values: [crypto.randomUUID(), journalId, line.accountId, line.contactId, line.debit, line.credit, line.description],
    })),
  ];

  // Baris Payment lama diganti kaki baru (alokasi ke invoice sama).
  for (const paymentId of paymentIds) {
    statements.push({
      sql: `DELETE FROM "PaymentAllocation" WHERE "paymentId"=?`,
      values: [paymentId],
    });
    statements.push({
      sql: `DELETE FROM "Payment" WHERE "id"=? AND "companyId"=?`,
      values: [paymentId, actor.companyId],
    });
  }
  for (const leg of newLegs) {
    const paymentId = crypto.randomUUID();
    statements.push({
      sql: `INSERT INTO "Payment" ("id","companyId","paymentNo","direction","contactId","cashAccountId","paymentDate","amount","method","journalEntryId","isDemoData","createdAt") VALUES (?,?,?,'IN',?,?,?,?,?,?,0,?)`,
      values: [
        paymentId,
        actor.companyId,
        await nextDocNo(actor.companyId, "PAY"),
        contactId ?? tx.invoice.contactId,
        leg.cashAccountId,
        tx.transDate.toISOString(),
        leg.amount,
        leg.method,
        journalId,
        nowIso,
      ],
    });
    statements.push({
      sql: `INSERT INTO "PaymentAllocation" ("id","paymentId","targetType","targetId","allocatedAmount") VALUES (?,?, 'SALES_INVOICE',?,?)`,
      values: [crypto.randomUUID(), paymentId, tx.invoiceId, leg.amount],
    });
  }

  statements.push({
    sql: `UPDATE "PosTransaction" SET "paymentMethod"=?,"cashAccountId"=?,"cashAccountName"=? WHERE "id"=? AND "companyId"=?`,
    values: [paymentMethod, headLeg.cashAccountId, headLeg.cashAccountName, tx.id, actor.companyId],
  });
  // Catatan invoice memuat metode lama ([Kasir ... - Tunai - KSR-..]):
  // ganti supaya detail tagihan tidak menampilkan metode basi.
  if (tx.invoice.notes && tx.paymentMethod && tx.invoice.notes.includes(tx.paymentMethod)) {
    statements.push({
      sql: `UPDATE "SalesInvoice" SET "notes"=? WHERE "id"=? AND "companyId"=?`,
      values: [tx.invoice.notes.replace(tx.paymentMethod, paymentMethod), tx.invoiceId, actor.companyId],
    });
  }

  await executeStatements(statements);
  return {
    transactionNo: tx.transactionNo,
    grandTotal,
    oldPayments: oldLegs,
    newPayments: newLegs,
    paymentMethod,
  };
}
