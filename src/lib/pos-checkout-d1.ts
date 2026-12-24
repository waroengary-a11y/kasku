import { prisma } from "@/lib/prisma";
import { executeD1Batch, getNextD1DocNumber, prepareD1Statement, type D1BatchDatabase, type D1PreparedStatement } from "@/lib/d1-batch";
import { expandRecipeItems, resolveStockUnitCost } from "@/lib/recipe-expansion";
import { getLatestPurchaseCosts } from "@/lib/stock-cost";
import type { ChannelSettingsPayload } from "@/lib/channel-settings";

interface CheckoutItem {
  productId: string;
  description: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  trackInventory: boolean;
  buyPrice: number;
}

interface JournalLineInput {
  accountId: string;
  contactId?: string | null;
  debit: number;
  credit: number;
  description: string;
}

interface JournalWrite {
  id: string;
  entryNo: string;
  memo: string;
  sourceId: string | null;
  lines: JournalLineInput[];
}

export interface D1PosCheckoutInput {
  companyId: string;
  cashierId: string;
  cashierName: string;
  // Nullable: transaksi owner tanpa shift tercatat dengan shiftId null.
  shiftId: string | null;
  contactId: string;
  channelId: string;
  channel: string;
  paymentMethod: string;
  // Pembayaran gabungan (multi) yang sudah diselesaikan route: satu
  // entri per kaki (metode + nominal + akun). Bila tidak ada, pakai
  // cara lama (satu paymentMethod + satu cashAccountId). paymentMethod
  // untuk split sudah berupa nama digabung ("Tunai + QRIS").
  payments?: Array<{ method: string; amount: number; cashAccountId: string; cashAccountName: string | null }>;
  cashAccountId: string;
  cashAccountName: string | null;
  salesAccountId: string;
  cogsAccountId?: string;
  inventoryAccountId?: string;
  platformReceivableId?: string;
  isOnlineChannel: boolean;
  channelSettings: ChannelSettingsPayload;
  items: CheckoutItem[];
  // Tanggal transaksi (pilihan Owner bisa lampau); createdAt = waktu
  // asli input, terpisah supaya jejak audit tidak ikut mundur.
  now: Date;
  createdAt?: Date;
  grossSubtotal: number;
  totalMerchantDiscount: number;
  channelDiscountTotal: number;
  finalGrandTotal: number;
  commissionAmount: number;
  fixedFeeAmount: number;
  deliverySubsidyAmount: number;
  notes?: string;
  // ID unik dari HP kasir (idempotency key) untuk transaksi offline.
  clientMutationId?: string;
}

function assertBalancedJournal(lines: JournalLineInput[]) {
  if (lines.length < 2) {
    throw new Error("Jurnal minimal harus memiliki 2 baris (Debit & Kredit).");
  }

  let totalDebit = 0;
  let totalCredit = 0;
  for (const line of lines) {
    if (line.debit < 0 || line.credit < 0) {
      throw new Error("Nilai debit/kredit tidak boleh negatif.");
    }
    if (line.debit === 0 && line.credit === 0) {
      throw new Error("Setiap baris jurnal harus memiliki nilai debit atau kredit.");
    }
    totalDebit += line.debit;
    totalCredit += line.credit;
  }

  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new Error(`Jurnal tidak seimbang: Debit ${totalDebit} ≠ Kredit ${totalCredit}.`);
  }
}

function buildJournalStatements(
  db: D1BatchDatabase,
  statements: D1PreparedStatement[],
  journal: JournalWrite,
  input: D1PosCheckoutInput,
  nowIso: string,
  createdIso: string,
) {
  statements.push(prepareD1Statement(
    db,
    `INSERT INTO "JournalEntry" ("id","companyId","entryNo","transDate","memo","sourceType","sourceId","status","isDemoData","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,'POSTED',0,?,?)`,
    [journal.id, input.companyId, journal.entryNo, nowIso, journal.memo, "SALE", journal.sourceId, createdIso, createdIso],
  ));
  for (const line of journal.lines) {
    statements.push(prepareD1Statement(
      db,
      `INSERT INTO "JournalLine" ("id","journalEntryId","accountId","contactId","debit","credit","description") VALUES (?,?,?,?,?,?,?)`,
      [crypto.randomUUID(), journal.id, line.accountId, line.contactId ?? null, line.debit, line.credit, line.description],
    ));
  }
}

export async function createPosCheckoutWithD1Batch(
  db: D1BatchDatabase,
  input: D1PosCheckoutInput,
) {
    const { companyId, contactId, channel, channelId, now, items, channelSettings } = input;
    const nowIso = now.toISOString();
    const createdIso = (input.createdAt ?? now).toISOString();
    const wibDate = new Date(now.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const recapTag = `[REKAP:${channelId}:${wibDate}]`;

    // Urai resep bertingkat (paket -> menu -> bahan baku) sampai daun
    // lewat helper bersama; daun trackInventory=false disaring di bawah.
    const deductions = expandRecipeItems(items, channelSettings.recipes ?? {});

    const [company, transactionContact, defaultWarehouse, existingRecap] = await Promise.all([
      prisma.company.findUnique({ where: { id: companyId }, select: { lockDate: true } }),
      prisma.contact.findFirst({ where: { id: contactId, companyId }, select: { name: true } }),
      prisma.warehouse.findFirst({ where: { companyId, isDefault: true }, select: { id: true } }),
      input.isOnlineChannel
        ? prisma.salesInvoice.findFirst({
            where: { companyId, contactId, status: "OPEN", notes: { contains: recapTag } },
            select: { id: true, invoiceNo: true, createdAt: true },
          })
        : Promise.resolve(null),
    ]);

    if (company?.lockDate && now <= company.lockDate) {
      throw new Error("Tanggal transaksi berada pada periode yang sudah dikunci (Lock Date).");
    }

    const deductionIds = [...deductions.keys()];
    const [deductionProducts, existingStocks] = defaultWarehouse && deductionIds.length
      ? await Promise.all([
          prisma.product.findMany({
            where: { id: { in: deductionIds }, companyId },
            select: { id: true, trackInventory: true, buyPrice: true },
          }),
          prisma.warehouseStock.findMany({
            where: { warehouseId: defaultWarehouse.id, productId: { in: deductionIds } },
            select: { productId: true, avgCost: true },
          }),
        ])
      : [[], []];

    const deductionProductMap = new Map(deductionProducts.map((product) => [product.id, product]));
    const stockCostMap = new Map(existingStocks.map((stock) => [stock.productId, Number(stock.avgCost)]));
    // Fallback biaya lapis kedua: harga pembelian terakhir di gudang
    // ini (per satuan stok), sebelum master buyPrice.
    const latestPurchaseCosts = defaultWarehouse && deductionIds.length
      ? await getLatestPurchaseCosts(defaultWarehouse.id, deductionIds)
      : new Map<string, number>();
    const stockWrites: Array<{ productId: string; qtyOut: number; unitCost: number }> = [];
    let totalCogsAmount = 0;

    if (defaultWarehouse) {
      for (const [productId, qtyOut] of deductions) {
        const product = deductionProductMap.get(productId);
        if (!product?.trackInventory) continue;
        const conversion = channelSettings.unitConversions?.[productId];
        // Sama seperti POS route — prioritas biaya per satuan stok:
        // avgCost > harga pembelian terakhir > buyPrice (terkonversi).
        const unitCost = resolveStockUnitCost({
          avgCost: stockCostMap.get(productId),
          latestPurchaseCost: latestPurchaseCosts.get(productId),
          buyPrice: Number(product.buyPrice),
          conversionFactor: conversion?.conversionFactor,
        });
        totalCogsAmount += qtyOut * unitCost;
        stockWrites.push({ productId, qtyOut, unitCost });
      }
    }

    // Reserve numbers before the atomic D1 batch. A failed batch may leave gaps,
    // but it cannot leave a partially written invoice, journal, payment, or stock move.
    const orderNo = await getNextD1DocNumber(db, companyId, "KSR");
    const invoiceNo = input.isOnlineChannel
      ? existingRecap ? null : await getNextD1DocNumber(db, companyId, "INV")
      : await getNextD1DocNumber(db, companyId, "INV");
    const paymentNo = input.isOnlineChannel || (input.payments && input.payments.length > 0) ? null : await getNextD1DocNumber(db, companyId, "PAY");
    const saleJournalNo = await getNextD1DocNumber(db, companyId, "JRN");

    const onlineAccountId = input.platformReceivableId || input.cashAccountId;
    // Offline gabungan: satu baris debit per kaki pembayaran (akunnya
    // masing-masing), satu baris kredit penjualan penuh — jurnal tetap
    // seimbang karena jumlah kaki = grandTotal (divalidasi route).
    const offlineSaleLines: JournalLineInput[] = input.payments && input.payments.length > 0
      ? [
          ...input.payments.map((leg) => ({
            accountId: leg.cashAccountId,
            contactId,
            debit: leg.amount,
            credit: 0,
            description: `Penerimaan Kasir ${orderNo} (${leg.method})`,
          })),
          { accountId: input.salesAccountId, contactId, debit: 0, credit: input.finalGrandTotal, description: `Penjualan Kasir ${orderNo}` },
        ]
      : [
          { accountId: input.cashAccountId, contactId, debit: input.finalGrandTotal, credit: 0, description: `Penerimaan Kasir ${orderNo}` },
          { accountId: input.salesAccountId, contactId, debit: 0, credit: input.finalGrandTotal, description: `Penjualan Kasir ${orderNo}` },
        ];
    const saleLines: JournalLineInput[] = input.isOnlineChannel
      ? [
          { accountId: onlineAccountId, contactId, debit: input.finalGrandTotal, credit: 0, description: `Piutang ${channel} (${orderNo})` },
          { accountId: input.salesAccountId, contactId, debit: 0, credit: input.finalGrandTotal, description: `Penjualan neto ${channel} (${orderNo})` },
        ]
      : offlineSaleLines;
    assertBalancedJournal(saleLines);

    const saleJournalId = crypto.randomUUID();
    const invoiceId = existingRecap?.id ?? crypto.randomUUID();
    const targetInvoiceNo = existingRecap?.invoiceNo ?? invoiceNo!;
    const invoiceCreatedAt = existingRecap?.createdAt ?? input.createdAt ?? now;
    const saleMemo = input.isOnlineChannel
      ? existingRecap
        ? `Kasir [${channel}] ${orderNo} → ${existingRecap.invoiceNo}`
        : `Rekap Kasir [${channel}] ${invoiceNo} (${orderNo})`
      : `Kasir [${channel}] ${orderNo} (${input.paymentMethod})`;

    const journals: JournalWrite[] = [{
      id: saleJournalId,
      entryNo: saleJournalNo,
      memo: saleMemo,
      sourceId: existingRecap?.id ?? null,
      lines: saleLines,
    }];

    const roundedCogs = Math.round(totalCogsAmount * 100) / 100;
    if (roundedCogs > 0 && input.cogsAccountId && input.inventoryAccountId) {
      const cogsJournalNo = await getNextD1DocNumber(db, companyId, "JRN");
      const cogsLines: JournalLineInput[] = [
        { accountId: input.cogsAccountId, debit: roundedCogs, credit: 0, description: `HPP Penjualan Kasir ${orderNo}` },
        { accountId: input.inventoryAccountId, debit: 0, credit: roundedCogs, description: `Persediaan Keluar Kasir ${orderNo}` },
      ];
      assertBalancedJournal(cogsLines);
      journals.push({
        id: crypto.randomUUID(),
        entryNo: cogsJournalNo,
        memo: `HPP Kasir ${orderNo} (${targetInvoiceNo})`,
        sourceId: invoiceId,
        lines: cogsLines,
      });
    }

    const statements: D1PreparedStatement[] = [];
    for (const journal of journals) {
      buildJournalStatements(db, statements, journal, input, nowIso, createdIso);
    }

    if (input.isOnlineChannel && existingRecap) {
      const totalCut = input.commissionAmount + input.fixedFeeAmount + input.deliverySubsidyAmount + input.channelDiscountTotal;
      const itemSummary = items.map((item) => `${item.qty}x ${item.description}`).join(", ");
      const lineDescription = `${orderNo} • ${itemSummary} (Bruto Rp ${Math.round(input.grossSubtotal).toLocaleString("id-ID")}${totalCut > 0 ? `, Pot. Rp ${Math.round(totalCut).toLocaleString("id-ID")}` : ""})`;
      const singleItem = items.length === 1 ? items[0] : null;
      const recapQty = singleItem ? singleItem.qty : 1;
      const recapUnitPrice = recapQty > 0 ? Math.round(input.finalGrandTotal / recapQty) : input.finalGrandTotal;

      statements.push(prepareD1Statement(
        db,
        `INSERT INTO "SalesInvoiceItem" ("id","salesInvoiceId","productId","description","qty","unitPrice","taxRate","lineTotal") VALUES (?,?,?,?,?,?,0,?)`,
        [crypto.randomUUID(), invoiceId, singleItem?.productId ?? null, lineDescription, recapQty, recapUnitPrice, input.finalGrandTotal],
      ));
      statements.push(prepareD1Statement(
        db,
        `UPDATE "SalesInvoice" SET "subtotal"="subtotal"+?,"grandTotal"="grandTotal"+?,"balanceDue"="balanceDue"+? WHERE "id"=? AND "companyId"=?`,
        [input.finalGrandTotal, input.finalGrandTotal, input.finalGrandTotal, invoiceId, companyId],
      ));
    } else if (input.isOnlineChannel) {
      const totalCut = input.commissionAmount + input.fixedFeeAmount + input.deliverySubsidyAmount + input.channelDiscountTotal;
      const itemSummary = items.map((item) => `${item.qty}x ${item.description}`).join(", ");
      const lineDescription = `${orderNo} • ${itemSummary} (Bruto Rp ${Math.round(input.grossSubtotal).toLocaleString("id-ID")}${totalCut > 0 ? `, Pot. Rp ${Math.round(totalCut).toLocaleString("id-ID")}` : ""})`;
      const singleItem = items.length === 1 ? items[0] : null;
      const recapQty = singleItem ? singleItem.qty : 1;
      const recapUnitPrice = recapQty > 0 ? Math.round(input.finalGrandTotal / recapQty) : input.finalGrandTotal;
      const notes = `${recapTag} Rekap Penjualan Kasir ${channel} (${wibDate})${input.notes ? ` | ${input.notes}` : ""}`;

      statements.push(prepareD1Statement(
        db,
        `INSERT INTO "SalesInvoice" ("id","companyId","invoiceNo","contactId","transDate","dueDate","status","subtotal","discountTotal","taxTotal","grandTotal","paidAmount","balanceDue","journalEntryId","createdById","notes","isDemoData","createdAt") VALUES (?,?,?,?,?,?,'OPEN',?,0,0,?,0,?,?,?,?,0,?)`,
        [invoiceId, companyId, targetInvoiceNo, contactId, nowIso, nowIso, input.finalGrandTotal, input.finalGrandTotal, input.finalGrandTotal, saleJournalId, input.cashierId, notes, createdIso],
      ));
      statements.push(prepareD1Statement(
        db,
        `INSERT INTO "SalesInvoiceItem" ("id","salesInvoiceId","productId","description","qty","unitPrice","taxRate","lineTotal") VALUES (?,?,?,?,?,?,0,?)`,
        [crypto.randomUUID(), invoiceId, singleItem?.productId ?? null, lineDescription, recapQty, recapUnitPrice, input.finalGrandTotal],
      ));
    } else {
      const invoiceNotes = [`[Kasir ${channel} - ${input.paymentMethod} - ${orderNo}]`, input.notes || ""].filter(Boolean).join(" | ");
      statements.push(prepareD1Statement(
        db,
        `INSERT INTO "SalesInvoice" ("id","companyId","invoiceNo","contactId","transDate","dueDate","status","subtotal","discountTotal","taxTotal","grandTotal","paidAmount","balanceDue","journalEntryId","createdById","notes","isDemoData","createdAt") VALUES (?,?,?,?,?,?,'PAID',?,?,0,?,?,0,?,?,?,0,?)`,
        [invoiceId, companyId, targetInvoiceNo, contactId, nowIso, nowIso, input.grossSubtotal, input.totalMerchantDiscount, input.finalGrandTotal, input.finalGrandTotal, saleJournalId, input.cashierId, invoiceNotes, createdIso],
      ));
      for (const item of items) {
        statements.push(prepareD1Statement(
          db,
          `INSERT INTO "SalesInvoiceItem" ("id","salesInvoiceId","productId","description","qty","unitPrice","taxRate","lineTotal") VALUES (?,?,?,?,?,?,0,?)`,
          [crypto.randomUUID(), invoiceId, item.productId, item.description, item.qty, item.unitPrice, item.lineTotal],
        ));
      }
      // Satu baris Payment + alokasi per kaki (gabungan) atau satu
      // baris penuh (cara lama) — keduanya teralokasi ke faktur sama.
      if (input.payments && input.payments.length > 0) {
        for (const leg of input.payments) {
          const legPaymentNo = await getNextD1DocNumber(db, companyId, "PAY");
          const legPaymentId = crypto.randomUUID();
          statements.push(prepareD1Statement(
            db,
            `INSERT INTO "Payment" ("id","companyId","paymentNo","direction","contactId","cashAccountId","paymentDate","amount","method","journalEntryId","isDemoData","createdAt") VALUES (?,?,?,'IN',?,?,?,?,?,?,0,?)`,
            [legPaymentId, companyId, legPaymentNo, contactId, leg.cashAccountId, nowIso, leg.amount, leg.method, saleJournalId, createdIso],
          ));
          statements.push(prepareD1Statement(
            db,
            `INSERT INTO "PaymentAllocation" ("id","paymentId","targetType","targetId","allocatedAmount") VALUES (?,?, 'SALES_INVOICE',?,?)`,
            [crypto.randomUUID(), legPaymentId, invoiceId, leg.amount],
          ));
        }
      } else {
        const paymentId = crypto.randomUUID();
        statements.push(prepareD1Statement(
          db,
          `INSERT INTO "Payment" ("id","companyId","paymentNo","direction","contactId","cashAccountId","paymentDate","amount","method","journalEntryId","isDemoData","createdAt") VALUES (?,?,?,'IN',?,?,?,?,?,?,0,?)`,
          [paymentId, companyId, paymentNo, contactId, input.cashAccountId, nowIso, input.finalGrandTotal, input.paymentMethod, saleJournalId, createdIso],
        ));
        statements.push(prepareD1Statement(
          db,
          `INSERT INTO "PaymentAllocation" ("id","paymentId","targetType","targetId","allocatedAmount") VALUES (?,?, 'SALES_INVOICE',?,?)`,
          [crypto.randomUUID(), paymentId, invoiceId, input.finalGrandTotal],
        ));
      }
    }

    for (const stock of stockWrites) {
      statements.push(prepareD1Statement(
        db,
        `INSERT INTO "WarehouseStock" ("id","warehouseId","productId","qtyOnHand","avgCost") VALUES (?,?,?,?,?) ON CONFLICT ("warehouseId","productId") DO UPDATE SET "qtyOnHand"="WarehouseStock"."qtyOnHand"+excluded."qtyOnHand"`,
        [crypto.randomUUID(), defaultWarehouse!.id, stock.productId, -stock.qtyOut, stock.unitCost],
      ));
      statements.push(prepareD1Statement(
        db,
        `INSERT INTO "StockMovement" ("id","warehouseId","productId","sourceType","sourceId","qtyIn","qtyOut","unitCost","movementDate") VALUES (?,?,?,'SALE',?,0,?,?,?)`,
        [crypto.randomUUID(), defaultWarehouse!.id, stock.productId, invoiceId, stock.qtyOut, stock.unitCost, nowIso],
      ));
    }

    statements.push(prepareD1Statement(
      db,
      `INSERT INTO "PosTransaction" ("id","companyId","transactionNo","invoiceId","shiftId","cashierId","cashierName","channelId","channelName","contactName","transDate","subtotal","discountTotal","commissionAmount","fixedFeeAmount","deliverySubsidy","grandTotal","paymentMethod","cashAccountId","cashAccountName","itemsJson","notes","clientMutationId","createdAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        crypto.randomUUID(), companyId, orderNo, invoiceId, input.shiftId, input.cashierId, input.cashierName,
        channelId, channel, transactionContact?.name ?? channel, nowIso, input.grossSubtotal,
        input.totalMerchantDiscount, input.commissionAmount, input.fixedFeeAmount,
        input.deliverySubsidyAmount, input.finalGrandTotal,
        input.isOnlineChannel ? channel : input.paymentMethod,
        input.isOnlineChannel ? null : input.cashAccountId,
        input.isOnlineChannel ? null : input.cashAccountName,
        JSON.stringify(items.map(({ productId, description, qty, unitPrice, lineTotal }) => ({ productId, description, qty, unitPrice, lineTotal }))),
        typeof input.notes === "string" && input.notes.trim() ? input.notes.trim() : null,
        input.clientMutationId ?? null,
        createdIso,
      ],
    ));

    await executeD1Batch(db, statements, "Gagal menyimpan transaksi POS. Tidak ada data transaksi yang diubah.");
    return {
      targetInvoiceId: invoiceId,
      targetInvoiceNo,
      posOrderNo: orderNo,
      targetInvoiceCreatedAt: invoiceCreatedAt,
    };
}
