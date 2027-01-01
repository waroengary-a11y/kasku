import { getSaleStockItems } from "@/lib/sale-stock-items";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getDocumentExtras, storeDocumentExtras } from "@/lib/document-extras";
import {
  getDeductionAccounts,
  getPaymentExtrasMap,
  getPaymentTags,
  previewNextPaymentNo,
} from "@/lib/payment-extras";
import { createBalancedJournal } from "@/lib/accounting";
import { deleteInvoicesSafely } from "@/lib/invoice-delete";
import { voidManualSalesInvoice } from "@/lib/pos-void";
import { PosVoidError } from "@/lib/pos-void-core";
import { hasPagePermission } from "@/lib/permissions";

// Kasir hanya boleh membuka/mengubah/menghapus faktur penjualan yang ia buat
// sendiri; owner boleh semua. Pembelian/Biaya TIDAK punya guard seperti ini
// (route [id] mereka hanya cek companyId), jadi guard ini khusus Penjualan.
// Faktur lama (createdById NULL — dibuat sebelum kolom ini ada) pemiliknya
// tidak tercatat, sehingga tetap bisa dibuka siapa pun di perusahaan itu.
async function assertOwnSalesInvoice(
  session: { companyId: string; userId: string; roleName: string },
  invoice: { createdById: string | null },
): Promise<NextResponse | null> {
  if (!invoice.createdById || invoice.createdById === session.userId) return null;
  // Role sudah dibaca sekali di getSession (P1-5): tanpa query ulang.
  if (session.roleName === "Owner") return null;
  return NextResponse.json({ error: "Faktur penjualan ini dibuat oleh kasir lain." }, { status: 403 });
}

interface EditItemInput {
  productId?: string | null;
  description: string;
  qty: number;
  unitPrice: number;
  taxRate: number;
  discount?: number;
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  const invoice = await prisma.salesInvoice.findFirst({
    where: { id, companyId: session.companyId },
    include: {
      contact: true,
      items: { include: { product: { select: { id: true, name: true, sku: true } } } },
    },
  });
  if (!invoice) return NextResponse.json({ error: "Tagihan tidak ditemukan." }, { status: 404 });

  const forbidden = await assertOwnSalesInvoice(session, invoice);
  if (forbidden) return forbidden;

  const payments = await prisma.paymentAllocation.findMany({
    where: { targetType: "SALES_INVOICE", targetId: id },
    include: { payment: true },
  });

  return NextResponse.json({
    invoice: {
      ...invoice,
      subtotal: Number(invoice.subtotal),
      taxTotal: Number(invoice.taxTotal),
      grandTotal: Number(invoice.grandTotal),
      paidAmount: Number(invoice.paidAmount),
      balanceDue: Number(invoice.balanceDue),
      items: invoice.items.map((it) => ({
        ...it,
        qty: Number(it.qty),
        unitPrice: Number(it.unitPrice),
        taxRate: Number(it.taxRate),
        lineTotal: Number(it.lineTotal),
      })),
    },
    payments: await (async () => {
      const extras = await getPaymentExtrasMap(payments.map((a: { payment: { id: string } }) => a.payment.id));
      return payments.map((a: (typeof payments)[number]) => ({
        ...a,
        allocatedAmount: Number(a.allocatedAmount),
        payment: {
          ...a.payment,
          amount: Number(a.payment.amount),
          reference: extras.get(a.payment.id)?.reference ?? null,
          tag: extras.get(a.payment.id)?.tag ?? null,
          deductionAmount: extras.get(a.payment.id)?.deductionAmount ?? 0,
          attachmentName: extras.get(a.payment.id)?.attachmentName ?? null,
        },
      }));
    })(),
    paymentForm: {
      nextPaymentNo: await previewNextPaymentNo(session.companyId),
      deductionAccounts: await getDeductionAccounts(session.companyId, "IN"),
      paymentTags: await getPaymentTags(session.companyId),
    },
  });
  } catch (err) {
    console.error("[GET /api/sales/invoices/[id]]", err);
    return NextResponse.json({ error: "Gagal mengambil data penjualan." }, { status: 500 });
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = await req.json();

  const existing = await prisma.salesInvoice.findFirst({
    where: { id, companyId: session.companyId },
  });
  if (!existing) return NextResponse.json({ error: "Tagihan tidak ditemukan." }, { status: 404 });

  const forbidden = await assertOwnSalesInvoice(session, existing);
  if (forbidden) return forbidden;

  if (body.action === "void") {
    try {
      const result = await voidManualSalesInvoice({
        actor: {
          companyId: session.companyId,
          userId: session.userId,
          name: session.name,
          isOwner: session.roleName === "Owner",
          hasPosPermission: hasPagePermission(session.permissions, "pos"),
        },
        invoiceId: id,
        reason: body.reason,
      });
      const updated = await prisma.salesInvoice.findFirst({
        where: { id, companyId: session.companyId },
      });
      return NextResponse.json({ ok: true, ...result, invoice: updated });
    } catch (err) {
      const status = err instanceof PosVoidError ? err.status : 500;
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Gagal membatalkan tagihan." },
        { status },
      );
    }
  }

  // Full Edit (diizinkan untuk OPEN, PARTIAL, maupun PAID selama belum VOID)
  if (existing.status === "VOID") {
    return NextResponse.json({ error: "Tagihan yang sudah dibatalkan tidak dapat diedit." }, { status: 400 });
  }

  const { contactId, transDate, dueDate, notes, items } = body as {
    contactId: string;
    transDate: string;
    dueDate: string;
    notes?: string;
    items: EditItemInput[];
  };

  if (!contactId || !transDate || !dueDate || !items?.length) {
    return NextResponse.json({ error: "Kontak, tanggal, jatuh tempo, dan item wajib diisi." }, { status: 400 });
  }

  let subtotal = 0;
  let discountTotal = 0;
  let taxTotal = 0;
  const computedItems = items.map((it) => {
    const qty = Number(it.qty) || 0;
    const unitPrice = Number(it.unitPrice) || 0;
    const taxRate = Number(it.taxRate) || 0;
    const discount = Number(it.discount) || 0;

    const lineSubtotalBeforeDiscount = qty * unitPrice;
    const lineDiscount = lineSubtotalBeforeDiscount * (discount / 100);
    const lineSubtotal = lineSubtotalBeforeDiscount - lineDiscount;
    const lineTax = lineSubtotal * (taxRate / 100);
    const lineTotal = lineSubtotal + lineTax;

    subtotal += lineSubtotal;
    discountTotal += lineDiscount;
    taxTotal += lineTax;
    return { ...it, lineTotal };
  });

  const extraDiscount = Number(body.extraDiscount) || 0;
  const withholding = Number(body.withholding) || 0;
  const extraCharges = (Number(body.shippingFee) || 0) + (Number(body.transactionFee) || 0);
  const netRevenue = Math.max(0, subtotal - extraDiscount - withholding + extraCharges);
  const grandTotal = netRevenue + taxTotal;

  // Reverse previous stock movements for this invoice
  const oldMovements = await prisma.stockMovement.findMany({
    where: { sourceType: "SALE", sourceId: id },
  });
  for (const m of oldMovements) {
    await prisma.warehouseStock.updateMany({
      where: { warehouseId: m.warehouseId, productId: m.productId },
      data: { qtyOnHand: { increment: Number(m.qtyOut) } },
    });
  }
  await prisma.stockMovement.deleteMany({ where: { sourceType: "SALE", sourceId: id } });

  // Hapus jurnal HPP lama milik faktur ini agar tidak double-count.
  // Saat dibuat (POST /api/sales/invoices), jurnal HPP per item ditulis
  // sebagai JournalEntry terpisah dengan sourceType SALES_INVOICE,
  // sourceId = id faktur, dan memo "HPP Penjualan ..." — pola yang sama
  // yang dikenali invoice-delete (semua jurnal SALES_INVOICE + sourceId
  // faktur dihapus saat faktur dihapus). Jurnal penjualan utama TIDAK
  // dihapus: ia diperbarui in-place di bawah (id-nya existing.journalEntryId).
  await prisma.journalEntry.deleteMany({
    where: {
      companyId: session.companyId,
      sourceType: "SALES_INVOICE",
      sourceId: id,
      memo: { startsWith: "HPP Penjualan" },
      ...(existing.journalEntryId ? { id: { not: existing.journalEntryId } } : {}),
    },
  });

  // Get account mappings
  const getMapped = async (key: string) => {
    const m = await prisma.accountMapping.findUnique({
      where: { companyId_mappingKey: { companyId: session.companyId, mappingKey: key } },
    });
    return m?.accountId;
  };
  const arAccountId = await getMapped("default_ar");
  const salesAccountId = await getMapped("default_sales");
  const taxOutAccountId = await getMapped("default_tax_out");
  const cogsAccountId = await getMapped("default_cogs");
  const inventoryAccountId = await getMapped("default_inventory");

  if (existing.journalEntryId && arAccountId && salesAccountId) {
    const newLines: Array<{
      accountId: string;
      contactId: string | null;
      debit: number;
      credit: number;
      description: string;
    }> = [
      { accountId: arAccountId, contactId, debit: grandTotal, credit: 0, description: `Piutang ${existing.invoiceNo}` },
      { accountId: salesAccountId, contactId: null, debit: 0, credit: subtotal, description: `Penjualan ${existing.invoiceNo}` },
    ];
    if (taxTotal > 0 && taxOutAccountId) {
      newLines.push({
        accountId: taxOutAccountId,
        contactId: null,
        debit: 0,
        credit: taxTotal,
        description: `PPN Keluaran ${existing.invoiceNo}`,
      });
    }

    await prisma.journalLine.deleteMany({ where: { journalEntryId: existing.journalEntryId } });
    await prisma.journalEntry.update({
      where: { id: existing.journalEntryId },
      data: {
        transDate: new Date(transDate),
        memo: `Tagihan Penjualan ${existing.invoiceNo}`,
        lines: { create: newLines },
      },
    });
  }

  // Re-apply stock movements
  const warehouse = await prisma.warehouse.findFirst({
    where: { companyId: session.companyId, isDefault: true },
  });
  if (warehouse) {
    for (const it of await getSaleStockItems(session.companyId, computedItems, warehouse.id)) {
      const qty = it.qty;
      const stock = await prisma.warehouseStock.findUnique({
        where: { warehouseId_productId: { warehouseId: warehouse.id, productId: it.productId } },
      });
      // Fallback berlapis (it.unitCost dari getSaleStockItems:
      // pembelian terakhir, lalu buyPrice terkonversi) bila baris stok
      // belum ada ATAU avgCost-nya masih 0 — agar HPP tidak tercatat 0.
      const stockAvgCost = stock ? Number(stock.avgCost) : 0;
      const unitCost = stockAvgCost > 0 ? stockAvgCost : it.unitCost;
      await prisma.warehouseStock.upsert({
        where: { warehouseId_productId: { warehouseId: warehouse.id, productId: it.productId } },
        update: { qtyOnHand: { decrement: qty } },
        create: { warehouseId: warehouse.id, productId: it.productId, qtyOnHand: -qty, avgCost: unitCost },
      });
      await prisma.stockMovement.create({
        data: {
          warehouseId: warehouse.id,
          productId: it.productId,
          sourceType: "SALE",
          sourceId: id,
          qtyOut: qty,
          unitCost: unitCost,
          movementDate: new Date(transDate),
        },
      });

      // Buat ulang jurnal HPP untuk movement baru ini, meniru persis
      // jurnal per item saat faktur dibuat (POST /api/sales/invoices).
      const cogsAmount = qty * unitCost;
      if (cogsAmount > 0 && cogsAccountId && inventoryAccountId) {
        await createBalancedJournal({
          companyId: session.companyId,
          transDate: new Date(transDate),
          memo: `HPP Penjualan ${existing.invoiceNo} - ${it.description}`,
          sourceType: "SALES_INVOICE",
          sourceId: id,
          lines: [
            {
              accountId: cogsAccountId,
              debit: cogsAmount,
              credit: 0,
              description: `HPP - ${it.description}`,
            },
            {
              accountId: inventoryAccountId,
              debit: 0,
              credit: cogsAmount,
              description: `Persediaan keluar - ${it.description}`,
            },
          ],
        });
      }
    }
  }

  const existingPaid = Number(existing.paidAmount) || 0;
  const newBalanceDue = Math.max(0, grandTotal - existingPaid);
  const newStatus = newBalanceDue <= 0 ? "PAID" : existingPaid > 0 ? "PARTIAL" : "OPEN";

  await prisma.salesInvoiceItem.deleteMany({ where: { salesInvoiceId: id } });
  const updated = await prisma.salesInvoice.update({
    where: { id },
    data: {
      contactId,
      transDate: new Date(transDate),
      dueDate: new Date(dueDate),
      notes: notes || null,
      subtotal,
      discountTotal: discountTotal + extraDiscount + withholding,
      taxTotal,
      grandTotal,
      balanceDue: newBalanceDue,
      status: newStatus,
      items: {
        create: computedItems.map((it) => ({
          productId: it.productId || null,
          description: it.description,
          qty: Number(it.qty),
          unitPrice: Number(it.unitPrice),
          taxRate: Number(it.taxRate),
          lineTotal: it.lineTotal,
        })),
      },
    },
    include: { items: true, contact: true },
  });

  await storeDocumentExtras("SalesInvoice", id, { reference: body.reference, tag: body.tag });
  return NextResponse.json({ invoice: updated });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  try {
    const invoice = await prisma.salesInvoice.findFirst({
      where: { id, companyId: session.companyId },
    });
    if (!invoice) return NextResponse.json({ error: "Tagihan tidak ditemukan." }, { status: 404 });
    const forbidden = await assertOwnSalesInvoice(session, invoice);
    if (forbidden) return forbidden;
    const result = await deleteInvoicesSafely({ kind: "sales", ids: [id], companyId: session.companyId });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gagal menghapus tagihan.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
