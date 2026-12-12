import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { verifyPassword } from "@/lib/password";
import { executeD1Batch, getD1Database, prepareD1Statement } from "@/lib/d1-batch";

// Reset seluruh data transaksi satu perusahaan: penjualan (faktur + POS),
// pembelian, dan biaya — beserta pembayaran, jurnal, dan pergerakan stok
// terkait. Stok dinolkan dan penomoran dokumen transaksi dimulai lagi dari 1.
// Data master (produk, resep, kontak, akun, gudang, karyawan, pengaturan)
// tidak disentuh. Khusus Owner, wajib ketik RESET + password owner.
const JOURNAL_SOURCE_TYPES = [
  "SALES_INVOICE",
  "SALE",
  "PURCHASE_INVOICE",
  "PURCHASE",
  "EXPENSE",
  "PAYMENT",
];
const STOCK_SOURCE_TYPES = ["PURCHASE", "SALE", "SALES_INVOICE"];
const RESET_DOC_TYPES = ["INV", "BILL", "EXP", "PAY"];

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { error: "Sesi tidak valid. Silakan login ulang." },
      { status: 401 }
    );
  }
  if (session.roleName !== "Owner") {
    return NextResponse.json(
      { error: "Hanya owner yang bisa mereset data transaksi." },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const confirmation =
    typeof body.confirmation === "string" ? body.confirmation.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (confirmation !== "RESET") {
    return NextResponse.json(
      { error: "Ketik RESET untuk mengonfirmasi reset data transaksi." },
      { status: 400 }
    );
  }
  if (!password) {
    return NextResponse.json(
      { error: "Masukkan password owner untuk mereset data transaksi." },
      { status: 400 }
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { passwordHash: true },
  });
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return NextResponse.json({ error: "Password owner salah." }, { status: 401 });
  }

  const companyId = session.companyId;

  const [salesInvoices, posTransactions, purchaseInvoices, expenses, payments] =
    await Promise.all([
      prisma.salesInvoice.count({ where: { companyId } }),
      prisma.posTransaction.count({ where: { companyId } }),
      prisma.purchaseInvoice.count({ where: { companyId } }),
      prisma.expense.count({ where: { companyId } }),
      prisma.payment.count({ where: { companyId } }),
    ]);
  const deleted = { salesInvoices, posTransactions, purchaseInvoices, expenses, payments };
  const summary =
    `Reset data transaksi oleh owner: ${salesInvoices} faktur penjualan, ` +
    `${posTransactions} transaksi POS, ${purchaseInvoices} faktur pembelian, ` +
    `${expenses} biaya, ${payments} pembayaran dihapus; stok dinolkan.`;

  const d1 = getD1Database();
  if (d1) {
    const journalWhere =
      `"companyId"=? AND ("sourceType" IN (${JOURNAL_SOURCE_TYPES.map(() => "?").join(",")}) ` +
      `OR "id" IN (SELECT "journalEntryId" FROM "SalesInvoice" WHERE "companyId"=? AND "journalEntryId" IS NOT NULL) ` +
      `OR "id" IN (SELECT "journalEntryId" FROM "PurchaseInvoice" WHERE "companyId"=? AND "journalEntryId" IS NOT NULL) ` +
      `OR "id" IN (SELECT "journalEntryId" FROM "Expense" WHERE "companyId"=? AND "journalEntryId" IS NOT NULL) ` +
      `OR "id" IN (SELECT "journalEntryId" FROM "Payment" WHERE "companyId"=? AND "journalEntryId" IS NOT NULL))`;
    const journalParams = [companyId, ...JOURNAL_SOURCE_TYPES, companyId, companyId, companyId, companyId];

    await executeD1Batch(
      d1,
      [
        prepareD1Statement(
          d1,
          `DELETE FROM "PaymentAllocation" WHERE "paymentId" IN (SELECT "id" FROM "Payment" WHERE "companyId"=?)`,
          [companyId]
        ),
        prepareD1Statement(
          d1,
          `DELETE FROM "JournalLine" WHERE "journalEntryId" IN (SELECT "id" FROM "JournalEntry" WHERE ${journalWhere})`,
          journalParams
        ),
        prepareD1Statement(d1, `DELETE FROM "JournalEntry" WHERE ${journalWhere}`, journalParams),
        prepareD1Statement(
          d1,
          `DELETE FROM "StockMovement" WHERE "sourceType" IN (${STOCK_SOURCE_TYPES.map(() => "?").join(",")}) ` +
            `AND "warehouseId" IN (SELECT "id" FROM "Warehouse" WHERE "companyId"=?)`,
          [...STOCK_SOURCE_TYPES, companyId]
        ),
        prepareD1Statement(d1, `DELETE FROM "PosTransaction" WHERE "companyId"=?`, [companyId]),
        prepareD1Statement(
          d1,
          `DELETE FROM "SalesInvoiceItem" WHERE "salesInvoiceId" IN (SELECT "id" FROM "SalesInvoice" WHERE "companyId"=?)`,
          [companyId]
        ),
        prepareD1Statement(d1, `DELETE FROM "SalesInvoice" WHERE "companyId"=?`, [companyId]),
        prepareD1Statement(
          d1,
          `DELETE FROM "PurchaseInvoiceItem" WHERE "purchaseInvoiceId" IN (SELECT "id" FROM "PurchaseInvoice" WHERE "companyId"=?)`,
          [companyId]
        ),
        prepareD1Statement(d1, `DELETE FROM "PurchaseInvoice" WHERE "companyId"=?`, [companyId]),
        prepareD1Statement(
          d1,
          `DELETE FROM "ExpenseItem" WHERE "expenseId" IN (SELECT "id" FROM "Expense" WHERE "companyId"=?)`,
          [companyId]
        ),
        prepareD1Statement(d1, `DELETE FROM "Expense" WHERE "companyId"=?`, [companyId]),
        prepareD1Statement(d1, `DELETE FROM "Payment" WHERE "companyId"=?`, [companyId]),
        prepareD1Statement(
          d1,
          `UPDATE "WarehouseStock" SET "qtyOnHand"=0, "avgCost"=0 ` +
            `WHERE "warehouseId" IN (SELECT "id" FROM "Warehouse" WHERE "companyId"=?)`,
          [companyId]
        ),
        prepareD1Statement(
          d1,
          `UPDATE "NumberSequence" SET "nextNumber"=1 WHERE "companyId"=? AND "docType" IN (${RESET_DOC_TYPES.map(() => "?").join(",")})`,
          [companyId, ...RESET_DOC_TYPES]
        ),
        prepareD1Statement(
          d1,
          `INSERT INTO "AuditLog" ("id","companyId","userId","action","auditableType","auditableId","summary","createdAt") VALUES (?,?,?,?,?,?,?,?)`,
          [
            crypto.randomUUID(),
            companyId,
            session.userId,
            "DELETE",
            "Company",
            companyId,
            summary,
            new Date().toISOString(),
          ]
        ),
      ],
      "Gagal mereset data transaksi. Tidak ada data yang diubah."
    );
  } else {
    // Jalur Prisma untuk SQLite lokal. Jurnal yang tertaut langsung dari
    // dokumen (journalEntryId) ikut dihapus walau sourceType-nya di luar daftar.
    const linkedJournalIds = (
      await Promise.all([
        prisma.salesInvoice.findMany({
          where: { companyId, journalEntryId: { not: null } },
          select: { journalEntryId: true },
        }),
        prisma.purchaseInvoice.findMany({
          where: { companyId, journalEntryId: { not: null } },
          select: { journalEntryId: true },
        }),
        prisma.expense.findMany({
          where: { companyId, journalEntryId: { not: null } },
          select: { journalEntryId: true },
        }),
        prisma.payment.findMany({
          where: { companyId, journalEntryId: { not: null } },
          select: { journalEntryId: true },
        }),
      ])
    )
      .flat()
      .map((row) => row.journalEntryId)
      .filter((id): id is string => Boolean(id));

    const journalWhere = {
      companyId,
      OR: [
        { sourceType: { in: JOURNAL_SOURCE_TYPES } },
        ...(linkedJournalIds.length > 0 ? [{ id: { in: linkedJournalIds } }] : []),
      ],
    };

    await prisma.$transaction([
      prisma.paymentAllocation.deleteMany({
        where: { payment: { companyId } },
      }),
      prisma.journalLine.deleteMany({
        where: { journalEntry: journalWhere },
      }),
      prisma.journalEntry.deleteMany({ where: journalWhere }),
      prisma.stockMovement.deleteMany({
        where: {
          sourceType: { in: STOCK_SOURCE_TYPES },
          warehouse: { companyId },
        },
      }),
      prisma.posTransaction.deleteMany({ where: { companyId } }),
      prisma.salesInvoiceItem.deleteMany({
        where: { salesInvoice: { companyId } },
      }),
      prisma.salesInvoice.deleteMany({ where: { companyId } }),
      prisma.purchaseInvoiceItem.deleteMany({
        where: { purchaseInvoice: { companyId } },
      }),
      prisma.purchaseInvoice.deleteMany({ where: { companyId } }),
      prisma.expenseItem.deleteMany({
        where: { expense: { companyId } },
      }),
      prisma.expense.deleteMany({ where: { companyId } }),
      prisma.payment.deleteMany({ where: { companyId } }),
      prisma.warehouseStock.updateMany({
        where: { warehouse: { companyId } },
        data: { qtyOnHand: 0, avgCost: 0 },
      }),
      prisma.numberSequence.updateMany({
        where: { companyId, docType: { in: RESET_DOC_TYPES } },
        data: { nextNumber: 1 },
      }),
      prisma.auditLog.create({
        data: {
          companyId,
          userId: session.userId,
          action: "DELETE",
          auditableType: "Company",
          auditableId: companyId,
          summary,
        },
      }),
    ]);
  }

  return NextResponse.json({
    ok: true,
    message: "Data transaksi berhasil direset.",
    deleted,
  });
}
