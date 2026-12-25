import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { storeDocumentExtras } from "@/lib/document-extras";
import { createBalancedJournal, getNextDocNumber } from "@/lib/accounting";
import { getChannelSettings } from "@/lib/channel-settings-server";

export async function GET(req: Request) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // ?mine=true (dipakai APK): kasir hanya melihat faktur yang ia buat
    // sendiri. Owner tetap melihat semua.
    const { searchParams } = new URL(req.url);
    const mineOnly = searchParams.get("mine") === "true";
    const where: { companyId: string; createdById?: string } = { companyId: session.companyId };

    if (mineOnly) {
      // Role sudah dibaca sekali di getSession (P1-5): tanpa query ulang.
      const isOwner = session.roleName === "Owner";
      if (!isOwner) where.createdById = session.userId;
    }

    // Daftar hanya butuh ringkasan faktur + JUMLAH item (teks N item di
    // kartu daftar) — rincian item dipakai detail lewat GET /[id].
    // Dulu include items+product TANPA LIMIT, kini _count + 100
    // faktur terbaru. (Sebelumnya _count tidak pernah dikirim server
    // sehingga teks jumlah item tidak pernah tampil.)
    const invoices = await prisma.purchaseInvoice.findMany({
      where,
      include: {
        contact: { select: { id: true, name: true } },
        _count: { select: { items: true } },
      },
      orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
      take: 100,
    });

    return NextResponse.json({ invoices });
  } catch (err) {
    console.error("[GET /api/purchases/invoices]", err);
    return NextResponse.json({ error: "Gagal mengambil data pembelian." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const { contactId, transDate, dueDate, items } = body;

    if (!contactId || !transDate || !dueDate) {
      return NextResponse.json(
        { error: "contactId, transDate, dan dueDate wajib diisi." },
        { status: 400 }
      );
    }

    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { error: "Minimal satu item harus diisi." },
        { status: 400 }
      );
    }

    // Verify contact belongs to company
    const contact = await prisma.contact.findFirst({
      where: { id: contactId, companyId: session.companyId },
    });
    if (!contact) {
      return NextResponse.json({ error: "Kontak tidak ditemukan." }, { status: 404 });
    }

    // Fetch account mappings
    const [apMapping, inventoryMapping, taxInMapping] = await Promise.all([
      prisma.accountMapping.findUnique({
        where: { companyId_mappingKey: { companyId: session.companyId, mappingKey: "default_ap" } },
      }),
      prisma.accountMapping.findUnique({
        where: { companyId_mappingKey: { companyId: session.companyId, mappingKey: "default_inventory" } },
      }),
      prisma.accountMapping.findUnique({
        where: { companyId_mappingKey: { companyId: session.companyId, mappingKey: "default_tax_in" } },
      }),
    ]);

    if (!apMapping) {
      return NextResponse.json({ error: "Akun Utang Usaha (default_ap) belum dikonfigurasi." }, { status: 400 });
    }
    if (!inventoryMapping) {
      return NextResponse.json({ error: "Akun Persediaan (default_inventory) belum dikonfigurasi." }, { status: 400 });
    }

    // Get default warehouse for inventory tracking
    const warehouse = await prisma.warehouse.findFirst({
      where: { companyId: session.companyId, isDefault: true },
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
        where: { id: { in: productIds }, companyId: session.companyId },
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

    const billNo = await getNextDocNumber(session.companyId, "BILL");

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
      companyId: session.companyId,
      transDate: new Date(transDate),
      memo: `Faktur Pembelian ${billNo} - ${contact.name}`,
      sourceType: "PURCHASE_INVOICE",
      lines: journalLines,
    });

    // Create invoice + items + stock updates sequentially (D1 does not support interactive $transaction)
    const invoice = await prisma.purchaseInvoice.create({
      data: {
        companyId: session.companyId,
        createdById: session.userId,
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
      const channelSettings = await getChannelSettings(session.companyId);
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
      const stockMap = new Map(existingStocks.map((s) => [s.productId, s]));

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
    return NextResponse.json({ invoice }, { status: 201 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal membuat Faktur Pembelian." },
      { status: 400 }
    );
  }
}
