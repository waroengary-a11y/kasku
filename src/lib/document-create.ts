import { prisma } from "@/lib/prisma";
import { createBalancedJournal, getNextDocNumber } from "@/lib/accounting";
import { storeDocumentExtras } from "@/lib/document-extras";
import { getSaleStockItems } from "@/lib/sale-stock-items";
import { getChannelSettings } from "@/lib/channel-settings-server";

// Pembuatan Tagihan Penjualan/Pembelian SATU jalur: dipakai route
// POST existing, konversi dokumen alur (Penawaran/Pemesanan/
// Pengiriman/Pesanan Pembelian), dan Import CSV — jurnal + stok
// selalu aturan yang sama persis. Kode dipindah apa adanya dari
// route POST; error dilempar sebagai DocumentCreateError(status).

export class DocumentCreateError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export async function createSalesInvoiceDoc(
  companyId: string,
  userId: string,
  body: Record<string, any>,
) {

  const { contactId, transDate, dueDate, notes, items, warehouseId: requestedWarehouseId } = body;

  if (!contactId || !transDate || !dueDate) {
    throw new DocumentCreateError("contactId, transDate, dan dueDate wajib diisi.", 400);
  }

  if (!Array.isArray(items) || items.length === 0) {
    throw new DocumentCreateError("Minimal satu item harus diisi.", 400);
  }

  // Verify contact belongs to company
  const contact = await prisma.contact.findFirst({
    where: { id: contactId, companyId: companyId },
  });
  if (!contact) {
    throw new DocumentCreateError("Kontak tidak ditemukan.", 404);
  }

  // Load required account mappings
  const [arMapping, salesMapping, taxOutMapping, cogsMapping, inventoryMapping] =
    await Promise.all([
      prisma.accountMapping.findUnique({
        where: { companyId_mappingKey: { companyId: companyId, mappingKey: "default_ar" } },
        include: { account: true },
      }),
      prisma.accountMapping.findUnique({
        where: { companyId_mappingKey: { companyId: companyId, mappingKey: "default_sales" } },
        include: { account: true },
      }),
      prisma.accountMapping.findUnique({
        where: { companyId_mappingKey: { companyId: companyId, mappingKey: "default_tax_out" } },
        include: { account: true },
      }),
      prisma.accountMapping.findUnique({
        where: { companyId_mappingKey: { companyId: companyId, mappingKey: "default_cogs" } },
        include: { account: true },
      }),
      prisma.accountMapping.findUnique({
        where: { companyId_mappingKey: { companyId: companyId, mappingKey: "default_inventory" } },
        include: { account: true },
      }),
    ]);

  if (!arMapping) {
    throw new DocumentCreateError("Akun Piutang Usaha (default_ar) belum dikonfigurasi.", 400);
  }
  if (!salesMapping) {
    throw new DocumentCreateError("Akun Pendapatan Penjualan (default_sales) belum dikonfigurasi.", 400);
  }

  // Compute totals and load products
  type ItemInput = {
    productId?: string;
    description: string;
    qty: number;
    unitPrice: number;
    taxRate?: number;
    discount?: number;
  };

  let subtotal = 0;
  let discountTotal = 0;
  let taxTotal = 0;

  const processedItems: Array<{
    productId?: string;
    description: string;
    qty: number;
    unitPrice: number;
    taxRate: number;
    lineTotal: number;
  }> = [];

  for (const item of items as ItemInput[]) {
    const qty = Number(item.qty) || 0;
    const unitPrice = Number(item.unitPrice) || 0;
    const taxRate = Number(item.taxRate) || 0;
    const discount = Number(item.discount) || 0;

    const lineSubtotalBeforeDiscount = qty * unitPrice;
    const lineDiscount = lineSubtotalBeforeDiscount * (discount / 100);
    const lineSubtotal = lineSubtotalBeforeDiscount - lineDiscount;
    const lineTax = lineSubtotal * (taxRate / 100);
    const lineTotal = lineSubtotal + lineTax;

    subtotal += lineSubtotal;
    discountTotal += lineDiscount;
    taxTotal += lineTax;

    processedItems.push({
      productId: item.productId || undefined,
      description: item.description,
      qty,
      unitPrice,
      taxRate,
      lineTotal,
    });
  }

  const extraDiscount = Number(body.extraDiscount) || 0;
  const withholding = Number(body.withholding) || 0;
  const extraCharges = (Number(body.shippingFee) || 0) + (Number(body.transactionFee) || 0);
  const downPayment = Number(body.downPayment) || 0;
  const netRevenue = Math.max(0, subtotal - extraDiscount - withholding + extraCharges);
  const grandTotal = netRevenue + taxTotal;
  const finalBalanceDue = Math.max(0, grandTotal - downPayment);

  // Auto-generate invoice number
  const invoiceNo = await getNextDocNumber(companyId, "INV");

  // Create invoice and items
  const invoice = await prisma.salesInvoice.create({
    data: {
      companyId: companyId,
      createdById: userId,
      invoiceNo,
      contactId,
      transDate: new Date(transDate),
      dueDate: new Date(dueDate),
      status: "OPEN",
      subtotal,
      discountTotal: discountTotal + extraDiscount + withholding,
      taxTotal,
      grandTotal,
      paidAmount: downPayment,
      balanceDue: finalBalanceDue,
      notes: notes || null,
      items: {
        create: processedItems,
      },
    },
    include: {
      items: {
        include: {
          product: { select: { id: true, name: true, sku: true, trackInventory: true } },
        },
      },
      contact: { select: { id: true, name: true } },
    },
  });

  // Build main journal lines: Debit AR, Credit Sales, Credit Tax Out
  const journalLines: Array<{
    accountId: string;
    contactId?: string | null;
    debit: number;
    credit: number;
    description?: string | null;
  }> = [
    {
      accountId: arMapping.accountId,
      contactId,
      debit: grandTotal,
      credit: 0,
      description: `Piutang Usaha - ${invoiceNo}`,
    },
    {
      accountId: salesMapping.accountId,
      contactId,
      debit: 0,
      credit: netRevenue,
      description: `Pendapatan Penjualan - ${invoiceNo}`,
    },
  ];

  if (taxTotal > 0 && taxOutMapping) {
    journalLines.push({
      accountId: taxOutMapping.accountId,
      contactId,
      debit: 0,
      credit: taxTotal,
      description: `PPN Keluaran - ${invoiceNo}`,
    });
  } else if (taxTotal > 0 && !taxOutMapping) {
    // Absorb tax into sales line if no tax mapping configured
    // Adjust sales credit to include tax
    journalLines[1].credit += taxTotal;
  }

  const journalEntry = await createBalancedJournal({
    companyId: companyId,
    transDate: new Date(transDate),
    memo: `Faktur Penjualan ${invoiceNo} - ${contact.name}`,
    sourceType: "SALES_INVOICE",
    sourceId: invoice.id,
    lines: journalLines,
  });

  // Link journal entry to invoice
  await prisma.salesInvoice.update({
    where: { id: invoice.id },
    data: { journalEntryId: journalEntry.id },
  });

  // Handle inventory tracking per item
  {
    const warehouse = await prisma.warehouse.findFirst({
      where: { companyId: companyId, ...(requestedWarehouseId ? { id: requestedWarehouseId } : { isDefault: true }) },
    });

    if (warehouse) {
      const warehouseId = warehouse.id;
      const saleStockItems = await getSaleStockItems(companyId, invoice.items, warehouseId);
      const itemProductIds = Array.from(new Set(saleStockItems.map((i: { productId: string }) => i.productId)));

      const existingStocks = await prisma.warehouseStock.findMany({
        where: {
          warehouseId,
          productId: { in: itemProductIds },
        },
      });
      const stockMap = new Map<string, { id: string; warehouseId: string; productId: string; qtyOnHand: unknown; avgCost: unknown }>(
        existingStocks.map((s: { id: string; warehouseId: string; productId: string; qtyOnHand: unknown; avgCost: unknown }) => [s.productId, s]),
      );

      for (const item of saleStockItems) {
        // Get current stock
        const stock = stockMap.get(item.productId);

        // Fallback berlapis (item.unitCost dari getSaleStockItems:
        // pembelian terakhir, lalu buyPrice terkonversi) bila baris
        // stok belum ada ATAU avgCost-nya masih 0 — agar HPP tidak 0.
        const stockAvgCost = stock ? Number(stock.avgCost) : 0;
        const avgCost = stockAvgCost > 0 ? stockAvgCost : item.unitCost;
        const qty = Number(item.qty);
        const cogsAmount = qty * avgCost;

        // Reduce stock quantity
        await prisma.warehouseStock.upsert({
          where: { warehouseId_productId: { warehouseId, productId: item.productId } },
          update: { qtyOnHand: { decrement: qty } },
          create: {
            warehouseId,
            productId: item.productId,
            qtyOnHand: -qty,
            avgCost,
          },
        });

        // Create stock movement
        await prisma.stockMovement.create({
          data: {
            warehouseId,
            productId: item.productId,
            sourceType: "SALE",
            sourceId: invoice.id,
            qtyIn: 0,
            qtyOut: qty,
            unitCost: avgCost,
            movementDate: new Date(transDate),
          },
        });

        // Post COGS journal only if there's a cost and mappings exist
        if (cogsAmount > 0 && cogsMapping && inventoryMapping) {
          await createBalancedJournal({
            companyId: companyId,
            transDate: new Date(transDate),
            memo: `HPP Penjualan ${invoiceNo} - ${item.description}`,
            sourceType: "SALES_INVOICE",
            sourceId: invoice.id,
            lines: [
              {
                accountId: cogsMapping.accountId,
                debit: cogsAmount,
                credit: 0,
                description: `HPP - ${item.description}`,
              },
              {
                accountId: inventoryMapping.accountId,
                debit: 0,
                credit: cogsAmount,
                description: `Persediaan keluar - ${item.description}`,
              },
            ],
          });
        }
      }
    }
  }

  // Return fresh invoice with journalEntryId set
  const finalInvoice = await prisma.salesInvoice.findUnique({
    where: { id: invoice.id },
    include: {
      contact: { select: { id: true, name: true } },
      items: {
        include: {
          product: { select: { id: true, name: true, sku: true } },
        },
      },
    },
  });

  await storeDocumentExtras("SalesInvoice", invoice.id, { reference: body.reference, tag: body.tag });
  // findUnique bisa null menurut tipe Prisma; invoice hasil create
  // adalah fallback yang pasti ada (baru saja dibuat di atas).
  return finalInvoice ?? invoice;
}

export async function createPurchaseBillDoc(
  companyId: string,
  userId: string,
  body: Record<string, any>,
) {

  const { contactId, transDate, dueDate, items } = body;

  if (!contactId || !transDate || !dueDate) {
    throw new DocumentCreateError("contactId, transDate, dan dueDate wajib diisi.", 400);
  }

  if (!Array.isArray(items) || items.length === 0) {
    throw new DocumentCreateError("Minimal satu item harus diisi.", 400);
  }

  // Verify contact belongs to company
  const contact = await prisma.contact.findFirst({
    where: { id: contactId, companyId: companyId },
  });
  if (!contact) {
    throw new DocumentCreateError("Kontak tidak ditemukan.", 404);
  }

  // Fetch account mappings
  const [apMapping, inventoryMapping, taxInMapping] = await Promise.all([
    prisma.accountMapping.findUnique({
      where: { companyId_mappingKey: { companyId: companyId, mappingKey: "default_ap" } },
    }),
    prisma.accountMapping.findUnique({
      where: { companyId_mappingKey: { companyId: companyId, mappingKey: "default_inventory" } },
    }),
    prisma.accountMapping.findUnique({
      where: { companyId_mappingKey: { companyId: companyId, mappingKey: "default_tax_in" } },
    }),
  ]);

  if (!apMapping) {
    throw new DocumentCreateError("Akun Utang Usaha (default_ap) belum dikonfigurasi.", 400);
  }
  if (!inventoryMapping) {
    throw new DocumentCreateError("Akun Persediaan (default_inventory) belum dikonfigurasi.", 400);
  }

  // Get default warehouse for inventory tracking
  const warehouse = await prisma.warehouse.findFirst({
    where: { companyId: companyId, isDefault: true },
  });

  // Compute totals and prepare item data
  type ItemInput = {
    productId?: string;
    description: string;
    qty: number;
    unit?: string;
    unitCost: number;
    taxRate?: number;
  };

  let subtotal = 0;
  let taxTotal = 0;

  const processedItems: Array<{
    productId?: string;
    description: string;
    qty: number;
    unit?: string;
    unitCost: number;
    taxRate: number;
    lineSubtotal: number;
    lineTotal: number;
    product?: { trackInventory: boolean; name: string; unit: string; purchaseAccountId: string | null; buyPrice: unknown };
  }> = [];

  // Pre-fetch all products referenced in items to prevent N+1 queries
  const productIds = Array.from(
    new Set(items.map((it: ItemInput) => it.productId).filter((id): id is string => Boolean(id)))
  );
  const productsMap = new Map();
  if (productIds.length > 0) {
    const fetchedProducts = await prisma.product.findMany({
      where: { id: { in: productIds }, companyId: companyId },
      select: { id: true, trackInventory: true, name: true, unit: true, purchaseAccountId: true, buyPrice: true },
    });
    for (const p of fetchedProducts) {
      productsMap.set(p.id, p);
    }
  }

  for (const item of items as ItemInput[]) {
    const qty = Number(item.qty) || 0;
    const unitCost = Number(item.unitCost) || 0;
    const taxRate = Number(item.taxRate) || 0;
    const lineSubtotal = qty * unitCost;
    const lineTax = lineSubtotal * (taxRate / 100);
    const lineTotal = lineSubtotal + lineTax;
    subtotal += lineSubtotal;
    taxTotal += lineTax;

    const product = item.productId ? productsMap.get(item.productId) : undefined;

    processedItems.push({
      productId: item.productId,
      description: item.description,
      qty,
      unit: item.unit,
      unitCost,
      taxRate,
      lineSubtotal,
      lineTotal,
      product,
    });
  }

  const extraDiscount = Number(body.extraDiscount) || 0;
  const withholding = Number(body.withholding) || 0;
  const extraCharges = (Number(body.shippingFee) || 0) + (Number(body.transactionFee) || 0);
  const downPayment = Number(body.downPayment) || 0;
  const netCost = Math.max(0, subtotal - extraDiscount - withholding + extraCharges);
  const grandTotal = netCost + taxTotal;
  const finalBalanceDue = Math.max(0, grandTotal - downPayment);

  const billNo = await getNextDocNumber(companyId, "BILL");

  // Build journal lines
  // Debit: Persediaan / Expense for each item group, Debit: PPN Masukan (if taxTotal > 0), Credit: Utang Usaha
  const journalLines: Array<{ accountId: string; debit: number; credit: number; description?: string; contactId?: string }> = [];

  // Group pembelian per akun (gunakan purchaseAccountId produk jika ada, fallback ke default_inventory)
  if (netCost > 0) {
    const accountTotals = new Map<string, number>();
    for (const it of processedItems) {
      const accId = it.product?.purchaseAccountId || inventoryMapping.accountId;
      accountTotals.set(accId, (accountTotals.get(accId) || 0) + it.lineSubtotal);
    }
    const entries = Array.from(accountTotals.entries());
    const scale = subtotal > 0 ? netCost / subtotal : 1;
    let allocated = 0;
    entries.forEach(([accId, amt], i) => {
      const debitAmt =
        i === entries.length - 1 ? netCost - allocated : Math.round(amt * scale);
      allocated += debitAmt;
      if (debitAmt > 0) {
        journalLines.push({
          accountId: accId,
          debit: debitAmt,
          credit: 0,
          description: `Pembelian - ${billNo}`,
          contactId,
        });
      }
    });
  }

  if (taxTotal > 0 && taxInMapping) {
    journalLines.push({
      accountId: taxInMapping.accountId,
      debit: taxTotal,
      credit: 0,
      description: `PPN Masukan - ${billNo}`,
      contactId,
    });
  }

  journalLines.push({
    accountId: apMapping.accountId,
    debit: 0,
    credit: grandTotal,
    description: `Utang Usaha - ${billNo}`,
    contactId,
  });

  // Create the journal entry first (outside interactive tx to avoid SQLite write-lock deadlock)
  const journal = await createBalancedJournal({
    companyId: companyId,
    transDate: new Date(transDate),
    memo: `Faktur Pembelian ${billNo} - ${contact.name}`,
    sourceType: "PURCHASE_INVOICE",
    lines: journalLines,
  });

  // Create invoice + items + stock updates sequentially (D1 does not support interactive $transaction)
  const invoice = await prisma.purchaseInvoice.create({
    data: {
      companyId: companyId,
      createdById: userId,
      billNo,
      contactId,
      transDate: new Date(transDate),
      dueDate: new Date(dueDate),
      status: "OPEN",
      subtotal,
      taxTotal,
      grandTotal,
      paidAmount: downPayment,
      balanceDue: finalBalanceDue,
      journalEntryId: journal.id,
      items: {
        create: processedItems.map((item) => ({
          productId: item.productId || null,
          description: item.description,
          qty: item.qty,
          unitCost: item.unitCost,
          taxRate: item.taxRate,
          lineTotal: item.lineTotal,
        })),
      },
    },
    include: {
      contact: { select: { id: true, name: true } },
      items: {
        include: { product: { select: { id: true, name: true, sku: true } } },
      },
    },
  });

  // Handle inventory tracking for each item (with optional unit conversion, e.g. 1 Kg -> 8 Potong)
  if (warehouse) {
    const channelSettings = await getChannelSettings(companyId);
    const unitConversions = channelSettings.unitConversions ?? {};

    const trackedProductIds = Array.from(
      new Set(
        processedItems
          .filter((it) => it.productId && it.product?.trackInventory)
          .map((it) => it.productId as string)
      )
    );

    const existingStocks = trackedProductIds.length > 0
      ? await prisma.warehouseStock.findMany({
          where: {
            warehouseId: warehouse.id,
            productId: { in: trackedProductIds },
          },
        })
      : [];
    const stockMap = new Map<string, { id: string; warehouseId: string; productId: string; qtyOnHand: unknown; avgCost: unknown }>(
      existingStocks.map((s: { id: string; warehouseId: string; productId: string; qtyOnHand: unknown; avgCost: unknown }) => [s.productId, s]),
    );

    for (const item of processedItems) {
      if (item.productId && item.product?.trackInventory) {
        const conv = unitConversions[item.productId];
        const itemUnitLower = (item.unit || "").trim().toLowerCase();
        const stockUnitLower = (item.product?.unit || conv?.stockUnit || "").trim().toLowerCase();
        const purchaseUnitLower = (conv?.purchaseUnit || "").trim().toLowerCase();
        const alreadyInStockUnit =
          Boolean(stockUnitLower) &&
          itemUnitLower === stockUnitLower &&
          stockUnitLower !== purchaseUnitLower;
        const factor =
          !alreadyInStockUnit && conv && conv.conversionFactor > 0 ? conv.conversionFactor : 1;
        const stockQtyIn = item.qty * factor;
        const stockUnitCost = item.unitCost / factor;

        // Jika buyPrice produk masih 0, isi otomatis dari harga pembelian ini
        if (Number(item.product.buyPrice) <= 0 && item.unitCost > 0) {
          const masterBuyPrice =
            alreadyInStockUnit && conv && conv.conversionFactor > 0
              ? item.unitCost * conv.conversionFactor
              : item.unitCost;
          await prisma.product.update({
            where: { id: item.productId },
            data: { buyPrice: masterBuyPrice },
          });
        }

        // Weighted average cost calculation
        const existingStock = stockMap.get(item.productId);

        const prevQty = existingStock ? Number(existingStock.qtyOnHand) : 0;
        const prevAvgCost = existingStock ? Number(existingStock.avgCost) : 0;
        const newQty = prevQty + stockQtyIn;
        const newAvgCost =
          newQty > 0
            ? (prevQty * prevAvgCost + stockQtyIn * stockUnitCost) / newQty
            : stockUnitCost;

        // Update local map so multiple items of the same product calculate consecutively
        stockMap.set(item.productId, {
          ...existingStock,
          id: existingStock?.id || "",
          warehouseId: warehouse.id,
          productId: item.productId,
          qtyOnHand: newQty as any,
          avgCost: newAvgCost as any,
        });

        await prisma.warehouseStock.upsert({
          where: { warehouseId_productId: { warehouseId: warehouse.id, productId: item.productId } },
          update: {
            qtyOnHand: newQty,
            avgCost: newAvgCost,
          },
          create: {
            warehouseId: warehouse.id,
            productId: item.productId,
            qtyOnHand: stockQtyIn,
            avgCost: stockUnitCost,
          },
        });

        await prisma.stockMovement.create({
          data: {
            warehouseId: warehouse.id,
            productId: item.productId,
            sourceType: "PURCHASE",
            sourceId: invoice.id,
            qtyIn: stockQtyIn,
            qtyOut: 0,
            unitCost: stockUnitCost,
            movementDate: new Date(transDate),
          },
        });
      }
    }
  }

  await storeDocumentExtras("PurchaseInvoice", invoice.id, { reference: body.reference, tag: body.tag });
  return invoice;
}

export async function createExpenseDoc(
  companyId: string,
  userId: string,
  body: Record<string, any>,
) {

  const { contactId, transDate, dueDate, items, payFromAccountId } = body;

  if (!transDate) {
    throw new DocumentCreateError("Tanggal transaksi wajib diisi.", 400);
  }
  if (!items || !Array.isArray(items) || items.length === 0) {
    throw new DocumentCreateError("Minimal satu item biaya diperlukan.", 400);
  }
  for (const item of items) {
    if (!item.accountId || !item.description || Number(item.amount) <= 0) {
      throw new DocumentCreateError("Setiap item harus memiliki akun, deskripsi, dan jumlah > 0.", 400);
    }
  }

  const grandTotal = items.reduce((sum: number, item: { amount: number }) => sum + Number(item.amount), 0);
  const expenseNo = await getNextDocNumber(companyId, "EXP");
  const parsedDate = new Date(transDate);

  // Determine credit account
  let creditAccountId: string;

  if (payFromAccountId) {
    // Paying immediately — credit the cash/bank account
    creditAccountId = payFromAccountId;
  } else {
    // Pay later — credit Utang Biaya (kewajiban_lancar) or fallback to default_ap
    const utangBiaya = await prisma.account.findFirst({
      where: {
        companyId: companyId,
        subCategory: "kewajiban_lancar",
      },
      orderBy: { code: "asc" },
    });

    if (utangBiaya) {
      creditAccountId = utangBiaya.id;
    } else {
      // Fallback: default_ap mapping
      const mapping = await prisma.accountMapping.findUnique({
        where: { companyId_mappingKey: { companyId: companyId, mappingKey: "default_ap" } },
        include: { account: true },
      });
      if (!mapping) {
        throw new DocumentCreateError("Akun Utang Biaya tidak ditemukan. Silakan atur pemetaan akun default_ap.", 400);
      }
      creditAccountId = mapping.accountId;
    }
  }

  // Build journal lines: Debit each expense account, Credit the offset account
  const journalLines = [
    ...items.map((item: { accountId: string; description: string; amount: number }) => ({
      accountId: item.accountId,
      contactId: contactId || null,
      debit: Number(item.amount),
      credit: 0,
      description: item.description,
    })),
    {
      accountId: creditAccountId,
      contactId: contactId || null,
      debit: 0,
      credit: grandTotal,
      description: `Biaya ${expenseNo}`,
    },
  ];

  const journalEntry = await createBalancedJournal({
    companyId: companyId,
    transDate: parsedDate,
    memo: `Biaya ${expenseNo}${contactId ? "" : ""}`,
    sourceType: "EXPENSE",
    lines: journalLines,
  });

  const status = payFromAccountId ? "PAID" : "OPEN";
  const paidAmount = payFromAccountId ? grandTotal : 0;

  const expense = await prisma.expense.create({
    data: {
      companyId: companyId,
      createdById: userId,
      expenseNo,
      contactId: contactId || null,
      transDate: parsedDate,
      dueDate: dueDate ? new Date(dueDate) : null,
      status,
      grandTotal,
      paidAmount,
      journalEntryId: journalEntry.id,
      items: {
        create: items.map((item: { accountId: string; description: string; amount: number }) => ({
          accountId: item.accountId,
          description: item.description,
          amount: Number(item.amount),
        })),
      },
    },
    include: {
      contact: { select: { id: true, name: true } },
      items: true,
    },
  });

  await storeDocumentExtras("Expense", expense.id, { reference: body.reference, tag: body.tag });
  return expense;
}
