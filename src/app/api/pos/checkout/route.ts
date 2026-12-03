import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createBalancedJournal, getNextDocNumber } from "@/lib/accounting";
import { getChannelSettings, calculateCartNetRevenue, DEFAULT_CHANNEL_SETTINGS } from "@/lib/channel-settings-server";
import { CHANNEL_IDS, type ChannelId } from "@/lib/channel-settings";
import { hasPagePermission, parseEmployeeSalesChannels } from "@/lib/permissions";
import { executeD1Statement, getD1Database, type D1BatchDatabase } from "@/lib/d1-batch";
import { createPosCheckoutWithD1Batch } from "@/lib/pos-checkout-d1";

interface PosItemInput {
  productId: string;
  qty: number;
  unitPrice: number;
  discountRp?: number;
  discountPct?: number;
  variantsLabel?: string;
}

const POS_PAYMENT_METHODS = ["Tunai", "QRIS", "Transfer Bank", "Kartu Debit"] as const;

async function createPosContact(companyId: string, name: string, d1: D1BatchDatabase | null) {
  if (!d1) {
    const contact = await prisma.contact.create({
      data: { companyId, name, type: "customer" },
      select: { id: true },
    });
    return contact.id;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await executeD1Statement(
    d1,
    `INSERT INTO "Contact" ("id","companyId","type","name","isDemoData","createdAt","updatedAt") VALUES (?,?, 'customer', ?,0,?,?)`,
    [id, companyId, name, now, now],
    "Gagal menyiapkan kontak transaksi POS.",
  );
  return id;
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let d1: D1BatchDatabase | null = null;
  let checkoutLease: { shiftId: string; leaseId: string } | null = null;
  try {
    d1 = getD1Database();
    const membership = await prisma.companyUser.findUnique({
      where: { companyId_userId: { companyId: session.companyId, userId: session.userId } },
      select: { isActive: true, role: { select: { name: true, permissions: true } } },
    });
    if (!membership?.isActive) return NextResponse.json({ error: "Akun karyawan tidak aktif." }, { status: 403 });
    const isOwner = membership.role.name === "Owner";
    if (!isOwner && !hasPagePermission(membership.role.permissions, "pos")) {
      return NextResponse.json({ error: "Akun ini tidak memiliki akses Kasir POS." }, { status: 403 });
    }
    const body = await req.json();
    const {
      contactId,
      items,
      cashAccountId: requestedCashAccountId,
      paymentMethod = "Tunai",
      channelId = "offline",
      channel = "Offline / Dine In",
      schemeId,
      extraDiscount = 0,
      merchantDiscount = 0,
      deliverySubsidy = 0,
      notes,
      tenderedAmount = 0,
      clientMutationId,
    } = body as {
      contactId?: string;
      items: PosItemInput[];
      cashAccountId?: string;
      paymentMethod?: string;
      channelId?: string;
      channel?: string;
      schemeId?: string;
      extraDiscount?: number;
      merchantDiscount?: number;
      deliverySubsidy?: number;
      notes?: string;
      tenderedAmount?: number;
      // ID unik dari HP kasir (idempotency key) untuk transaksi offline.
      clientMutationId?: string;
    };

    if (!CHANNEL_IDS.includes(channelId as ChannelId)) {
      return NextResponse.json({ error: "Channel penjualan tidak valid." }, { status: 400 });
    }
    if (!isOwner && !parseEmployeeSalesChannels(membership.role.permissions).includes(channelId as ChannelId)) {
      return NextResponse.json({ error: "Anda tidak memiliki akses untuk mencatat channel penjualan ini." }, { status: 403 });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: "Pilih minimal 1 produk." }, { status: 400 });
    }

    // Idempotency: kiriman ulang (mis. antrean offline terkirim 2x atau
    // retry setelah timeout) dengan clientMutationId yang sama langsung
    // mengembalikan invoice yang sudah ada, tanpa membuat transaksi baru.
    // Dicek sebelum shift/lease supaya replay tetap berhasil walau shift
    // sudah ditutup setelah transaksi pertama tersimpan.
    const mutationId =
      typeof clientMutationId === "string" && clientMutationId.trim()
        ? clientMutationId.trim()
        : null;
    if (mutationId) {
      const existing = await prisma.posTransaction.findFirst({
        where: { companyId: session.companyId, clientMutationId: mutationId },
        select: {
          invoiceId: true,
          transactionNo: true,
          grandTotal: true,
          paymentMethod: true,
          commissionAmount: true,
          fixedFeeAmount: true,
          createdAt: true,
        },
      });
      if (existing) {
        const existingInvoice = existing.invoiceId
          ? await prisma.salesInvoice.findUnique({
              where: { id: existing.invoiceId },
              select: { invoiceNo: true },
            })
          : null;
        const existingTotal = Number(existing.grandTotal) || 0;
        return NextResponse.json({
          success: true,
          replayed: true,
          invoice: {
            id: existing.invoiceId ?? existing.transactionNo,
            invoiceNo: existingInvoice?.invoiceNo ?? existing.transactionNo,
            transactionNo: existing.transactionNo,
            grandTotal: existingTotal,
            netRevenue: existingTotal,
            commissionAmount: Number(existing.commissionAmount) || 0,
            fixedFeeAmount: Number(existing.fixedFeeAmount) || 0,
            paymentMethod: existing.paymentMethod,
            tenderedAmount: existingTotal,
            changeAmount: 0,
            createdAt: existing.createdAt,
          },
        });
      }
    }

    // Untuk channel online, akun penerimaan berasal dari pemetaan Piutang Platform.
    const isOnlineChannelEarly = channelId !== "offline";
    let cashAccountId = requestedCashAccountId || "";
    let cashAccountName: string | null = null;
    const activeShift = await prisma.cashierShift.findUnique({ where: { registerLockKey: session.companyId } });
    if (!activeShift || activeShift.status !== "OPEN") {
      return NextResponse.json({ error: "Buka shift kasir terlebih dahulu sebelum menyimpan transaksi." }, { status: 409 });
    }
    if (activeShift.cashierId !== session.userId) {
      return NextResponse.json({ error: `Kasir POS sedang digunakan oleh ${activeShift.cashierName}. Transaksi hanya dapat dibuat oleh kasir yang membuka shift.` }, { status: 409 });
    }

    const channelSettings = await getChannelSettings(session.companyId);
    if (!isOnlineChannelEarly) {
      if (!POS_PAYMENT_METHODS.includes(paymentMethod as (typeof POS_PAYMENT_METHODS)[number])) {
        return NextResponse.json({ error: "Metode pembayaran POS tidak valid." }, { status: 400 });
      }
      cashAccountId = paymentMethod === "Tunai"
        ? activeShift.cashAccountId
        : channelSettings.paymentAccountMappings?.[paymentMethod] || "";
      if (!cashAccountId) {
        return NextResponse.json({ error: `Akun untuk ${paymentMethod} belum dipetakan. Minta owner mengaturnya di Pemetaan Pembayaran POS.` }, { status: 400 });
      }
      const cashAccount = await prisma.account.findFirst({
        where: { id: cashAccountId, companyId: session.companyId, isCashBank: true },
        select: { id: true, name: true },
      });
      if (!cashAccount) {
        return NextResponse.json({ error: "Akun penerimaan pembayaran tidak valid. Periksa pemetaan pembayaran POS." }, { status: 400 });
      }
      cashAccountName = cashAccount.name;
    }

    const leaseId = crypto.randomUUID();
    const leaseUntil = new Date(Date.now() + 5 * 60 * 1000);
    const leaseNow = new Date();
    const leaseAcquired = d1
      ? (await executeD1Statement(
          d1,
          `UPDATE "CashierShift" SET "checkoutLeaseId"=?,"checkoutLeaseUntil"=? WHERE "id"=? AND "status"='OPEN' AND "registerLockKey"=? AND ("checkoutLeaseId" IS NULL OR "checkoutLeaseUntil"<=?)`,
          [leaseId, leaseUntil.toISOString(), activeShift.id, session.companyId, leaseNow.toISOString()],
          "Gagal mengunci transaksi kasir yang sedang diproses.",
        )).meta?.changes === 1
      : (await prisma.cashierShift.updateMany({
          where: {
            id: activeShift.id,
            status: "OPEN",
            registerLockKey: session.companyId,
            OR: [
              { checkoutLeaseId: null },
              { checkoutLeaseUntil: { lte: leaseNow } },
            ],
          },
          data: { checkoutLeaseId: leaseId, checkoutLeaseUntil: leaseUntil },
        })).count === 1;
    if (!leaseAcquired) {
      return NextResponse.json({ error: "Transaksi POS lain sedang diproses. Tunggu sampai selesai lalu coba lagi." }, { status: 409 });
    }
    checkoutLease = { shiftId: activeShift.id, leaseId };

    // 1. Kontak pelanggan: untuk channel online pakai nama platform (GoFood/GrabFood/ShopeeFood), offline pakai Pelanggan Umum
    const isOnlineChannel = channelId !== "offline";
    let targetContactId = contactId;
    if (!targetContactId) {
      if (isOnlineChannel) {
        const platformName = channel || channelId;
        const platformContact = await prisma.contact.findFirst({
          where: {
            companyId: session.companyId,
            type: { contains: "customer" },
            name: platformName,
          },
        });
        if (!platformContact) {
          targetContactId = await createPosContact(session.companyId, platformName, d1);
        } else {
          targetContactId = platformContact.id;
        }
      } else {
        // Dine In / offline: pakai kontak "Pelanggan Umum". Jangan pernah
        // fallback ke sembarang kontak pelanggan — sebelumnya fallback itu
        // mengambil kontak customer pertama di database, yang kebetulan
        // "GoFood" (dibuat otomatis dari order GoFood), sehingga semua
        // struk Dine In tercatat pelanggannya GoFood.
        const defaultContact = await prisma.contact.findFirst({
          where: {
            companyId: session.companyId,
            type: { contains: "customer" },
            name: { in: ["Pelanggan Umum", "Umum", "Pelanggan Kasir", "Customer"] },
          },
        });
        if (!defaultContact) {
          targetContactId = await createPosContact(session.companyId, "Pelanggan Umum", d1);
        } else {
          targetContactId = defaultContact.id;
        }
      }
    }

    // 2. Ambil semua mapping akun yang dibutuhkan sekaligus
    const mappings = await prisma.accountMapping.findMany({
      where: {
        companyId: session.companyId,
        mappingKey: { in: ["default_sales", "default_cogs", "default_inventory", "default_ar", "platform_receivable"] },
      },
    });

    const getMapping = (key: string) => mappings.find((m: { mappingKey: string; accountId: string }) => m.mappingKey === key)?.accountId;
    const salesAccountId = getMapping("default_sales");
    if (!salesAccountId) {
      return NextResponse.json({ error: "Akun Pendapatan Penjualan (default_sales) belum dikonfigurasi." }, { status: 400 });
    }
    const cogsAccountId = getMapping("default_cogs");
    const inventoryAccountId = getMapping("default_inventory");
    // Untuk channel online: gunakan akun Piutang Platform jika ada, fallback ke akun AR default, lalu akun kas
    const platformReceivableId = getMapping("platform_receivable") ?? getMapping("default_ar") ?? cashAccountId;

    // 3. Ambil data produk
    const productIds = items.map((i) => i.productId);
    const dbProducts = await prisma.product.findMany({
      where: { id: { in: productIds }, companyId: session.companyId },
    });
    const productMap = new Map(dbProducts.map((p) => [p.id, p]));

    let grossSubtotal = 0;   // Penjualan bruto (sebelum diskon/komisi)
    let itemDiscountTotal = 0; // Diskon per item dari kasir
    const processedItems: Array<{
      productId: string; description: string; qty: number;
      unitPrice: number; taxRate: number; lineTotal: number;
      trackInventory: boolean; buyPrice: number;
    }> = [];

    for (const item of items) {
      const prod = productMap.get(item.productId);
      if (!prod) continue;

      const qty = Math.max(1, Number(item.qty) || 1);
      const unitPrice = Number(item.unitPrice ?? prod.sellPrice) || 0;
      const discountRp = Math.max(0, Number(item.discountRp) || 0);
      const discountPct = Number(item.discountPct) || 0;

      const rawLine = qty * unitPrice;
      const lineDisc = discountRp > 0
        ? Math.min(discountRp * qty, rawLine)
        : rawLine * (discountPct / 100);

      grossSubtotal += rawLine;
      itemDiscountTotal += lineDisc;

      processedItems.push({
        productId: prod.id,
        description: item.variantsLabel ? `${prod.name} [${item.variantsLabel}]` : prod.name,
        qty,
        unitPrice,
        taxRate: 0,
        lineTotal: rawLine - lineDisc,
        trackInventory: prod.trackInventory,
        buyPrice: Number(prod.buyPrice) || 0,
      });
    }

    if (processedItems.length === 0) {
      return NextResponse.json({ error: "Item yang dipilih tidak valid." }, { status: 400 });
    }

    // 4. Hitung net revenue berdasarkan channel settings & skema
    const chCfg = channelSettings.channels.find((c: { channelId: string }) => c.channelId === channelId) ??
      DEFAULT_CHANNEL_SETTINGS.channels.find((c: { channelId: string }) => c.channelId === "offline")!;

    const resolvedSchemeId = schemeId || chCfg.defaultSchemeId;
    const scheme = channelSettings.schemes.find((s: { id: string }) => s.id === resolvedSchemeId) ??
      (DEFAULT_CHANNEL_SETTINGS.schemes[0]);

    const channelDiscountTotal = (Number(merchantDiscount) || 0) + (Number(extraDiscount) || 0);
    const totalMerchantDiscount = itemDiscountTotal + channelDiscountTotal;
    const subtotalAfterItemDisc = grossSubtotal - itemDiscountTotal;

    // Kalkulasi penerimaan bersih (net revenue) menggunakan skema + override potongan tetap per produk
    const calcResult = calculateCartNetRevenue(
      processedItems.map((p) => ({ productId: p.productId, qty: p.qty, lineNet: p.lineTotal })),
      (Number(merchantDiscount) || 0) + (Number(extraDiscount) || 0),
      Number(deliverySubsidy) || 0,
      chCfg,
      scheme,
      channelSettings
    );

    const netRevenue = calcResult.netRevenue;
    const commissionAmount = calcResult.commissionAmount;
    const fixedFeeAmount = calcResult.fixedFee;
    const deliverySubsidyAmount = calcResult.deliverySubsidy;

    // Untuk offline: langsung kas/bank, untuk online: Piutang Platform (dikelompokkan per platform per hari)
    const receivedAmount = isOnlineChannel ? netRevenue : Math.max(0, subtotalAfterItemDisc - (Number(extraDiscount) || 0));
    const now = new Date();
    const finalGrandTotal = receivedAmount;

    if (isOnlineChannel && !(platformReceivableId || cashAccountId)) {
      return NextResponse.json({ error: "Akun Piutang Usaha / Kas belum dikonfigurasi." }, { status: 400 });
    }

    const transactionResult = d1
      ? await createPosCheckoutWithD1Batch(d1, {
          companyId: session.companyId,
          cashierId: session.userId,
          cashierName: session.name,
          shiftId: activeShift.id,
          contactId: targetContactId,
          channelId,
          channel,
          paymentMethod,
          cashAccountId,
          cashAccountName,
          salesAccountId,
          cogsAccountId,
          inventoryAccountId,
          platformReceivableId,
          isOnlineChannel,
          channelSettings,
          items: processedItems,
          now,
          grossSubtotal,
          totalMerchantDiscount,
          channelDiscountTotal,
          finalGrandTotal,
          commissionAmount,
          fixedFeeAmount,
          deliverySubsidyAmount,
          notes: typeof notes === "string" ? notes : undefined,
          clientMutationId: mutationId ?? undefined,
        })
      // The Prisma transaction below is only for local SQLite. D1 commits the full
      // checkout through its native atomic batch in createPosCheckoutWithD1Batch.
      : await prisma.$transaction(async (tx) => {
      let txInvoiceId: string;
      let txInvoiceNo: string;
      let txOrderNo: string;
      let txInvoiceCreatedAt: Date;

      if (isOnlineChannel) {
        const effectiveOnlineAccountId = platformReceivableId || cashAccountId;

        // Nomor transaksi kasir (KSR-xxxx) & tanggal WIB
        txOrderNo = await getNextDocNumber(session.companyId, "KSR", tx);
        const wibDateStr = new Date(now.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const recapTag = `[REKAP:${channelId}:${wibDateStr}]`;

        const totalCut = commissionAmount + fixedFeeAmount + deliverySubsidyAmount + (Number(merchantDiscount) || 0) + (Number(extraDiscount) || 0);
        const itemSummary = processedItems.map((p) => `${p.qty}x ${p.description}`).join(", ");
        const lineDescription = `${txOrderNo} • ${itemSummary} (Bruto Rp ${Math.round(grossSubtotal).toLocaleString("id-ID")}${totalCut > 0 ? `, Pot. Rp ${Math.round(totalCut).toLocaleString("id-ID")}` : ""})`;
        const singleItem = processedItems.length === 1 ? processedItems[0] : null;
        const recapLineProductId = singleItem ? singleItem.productId : null;
        const recapLineQty = singleItem ? singleItem.qty : 1;
        const recapLineUnitPrice = recapLineQty > 0 ? Math.round(receivedAmount / recapLineQty) : receivedAmount;

        // Cari tagihan OPEN untuk platform & tanggal yang sama
        const existingRecap = await tx.salesInvoice.findFirst({
          where: {
            companyId: session.companyId,
            contactId: targetContactId,
            status: "OPEN",
            notes: { contains: recapTag },
          },
        });

        if (existingRecap) {
          await createBalancedJournal({
            companyId: session.companyId,
            transDate: now,
            memo: `Kasir [${channel}] ${txOrderNo} → ${existingRecap.invoiceNo}`,
            sourceType: "SALE",
            sourceId: existingRecap.id,
            lines: [
              {
                accountId: effectiveOnlineAccountId,
                contactId: targetContactId,
                debit: receivedAmount,
                credit: 0,
                description: `Piutang ${channel} (${txOrderNo})`,
              },
              {
                accountId: salesAccountId,
                contactId: targetContactId,
                debit: 0,
                credit: receivedAmount,
                description: `Penjualan neto ${channel} (${txOrderNo})`,
              },
            ],
          }, tx);

          await tx.salesInvoiceItem.create({
            data: {
              salesInvoiceId: existingRecap.id,
              productId: recapLineProductId,
              description: lineDescription,
              qty: recapLineQty,
              unitPrice: recapLineUnitPrice,
              taxRate: 0,
              lineTotal: receivedAmount,
            },
          });

          const updated = await tx.salesInvoice.update({
            where: { id: existingRecap.id },
            data: {
              subtotal: { increment: receivedAmount },
              grandTotal: { increment: receivedAmount },
              balanceDue: { increment: receivedAmount },
            },
          });

          txInvoiceId = updated.id;
          txInvoiceNo = updated.invoiceNo;
          txInvoiceCreatedAt = updated.createdAt;
        } else {
          const invoiceNo = await getNextDocNumber(session.companyId, "INV", tx);
          const journal = await createBalancedJournal({
            companyId: session.companyId,
            transDate: now,
            memo: `Rekap Kasir [${channel}] ${invoiceNo} (${txOrderNo})`,
            sourceType: "SALE",
            lines: [
              {
                accountId: effectiveOnlineAccountId,
                contactId: targetContactId,
                debit: receivedAmount,
                credit: 0,
                description: `Piutang ${channel} (${txOrderNo})`,
              },
              {
                accountId: salesAccountId,
                contactId: targetContactId,
                debit: 0,
                credit: receivedAmount,
                description: `Penjualan neto ${channel} (${txOrderNo})`,
              },
            ],
          }, tx);

          const created = await tx.salesInvoice.create({
            data: {
              companyId: session.companyId,
              invoiceNo,
              contactId: targetContactId,
              transDate: now,
              dueDate: now,
              status: "OPEN",
              subtotal: receivedAmount,
              discountTotal: 0,
              taxTotal: 0,
              grandTotal: receivedAmount,
              paidAmount: 0,
              balanceDue: receivedAmount,
              journalEntryId: journal.id,
              notes: `${recapTag} Rekap Penjualan Kasir ${channel} (${wibDateStr})${notes ? ` | ${notes}` : ""}`,
              items: {
                create: [
                  {
                    productId: recapLineProductId,
                    description: lineDescription,
                    qty: recapLineQty,
                    unitPrice: recapLineUnitPrice,
                    taxRate: 0,
                    lineTotal: receivedAmount,
                  },
                ],
              },
            },
          });

          txInvoiceId = created.id;
          txInvoiceNo = created.invoiceNo;
          txInvoiceCreatedAt = created.createdAt;
        }
      } else {
        // Offline: 1 transaksi = 1 SalesInvoice PAID + Payment langsung
        const invoiceNo = await getNextDocNumber(session.companyId, "INV", tx);
        const paymentNo = await getNextDocNumber(session.companyId, "PAY", tx);
        txOrderNo = await getNextDocNumber(session.companyId, "KSR", tx);

        const journal = await createBalancedJournal({
          companyId: session.companyId,
          transDate: now,
          memo: `Kasir [${channel}] ${txOrderNo} (${paymentMethod})`,
          sourceType: "SALE",
          lines: [
            {
              accountId: cashAccountId,
              contactId: targetContactId,
              debit: receivedAmount,
              credit: 0,
              description: `Penerimaan Kasir ${txOrderNo}`,
            },
            {
              accountId: salesAccountId,
              contactId: targetContactId,
              debit: 0,
              credit: receivedAmount,
              description: `Penjualan Kasir ${txOrderNo}`,
            },
          ],
        }, tx);

        const invoice = await tx.salesInvoice.create({
          data: {
            companyId: session.companyId,
            invoiceNo,
            contactId: targetContactId,
            transDate: now,
            dueDate: now,
            status: "PAID",
            subtotal: grossSubtotal,
            discountTotal: totalMerchantDiscount,
            taxTotal: 0,
            grandTotal: finalGrandTotal,
            paidAmount: finalGrandTotal,
            balanceDue: 0,
            journalEntryId: journal.id,
            notes: [`[Kasir ${channel} - ${paymentMethod} - ${txOrderNo}]`, notes || ""].filter(Boolean).join(" | "),
            items: {
              create: processedItems.map((p) => ({
                productId: p.productId,
                description: p.description,
                qty: p.qty,
                unitPrice: p.unitPrice,
                taxRate: 0,
                lineTotal: p.lineTotal,
              })),
            },
          },
        });

        await tx.payment.create({
          data: {
            companyId: session.companyId,
            paymentNo,
            direction: "IN",
            contactId: targetContactId,
            cashAccountId,
            paymentDate: now,
            amount: finalGrandTotal,
            method: paymentMethod,
            journalEntryId: journal.id,
            allocations: {
              create: {
                targetType: "SALES_INVOICE",
                targetId: invoice.id,
                allocatedAmount: finalGrandTotal,
              },
            },
          },
        });

        txInvoiceId = invoice.id;
        txInvoiceNo = invoice.invoiceNo;
        txInvoiceCreatedAt = invoice.createdAt;
      }

      // 9. Potong Stok (jika menu punya Resep/BOM, potong bahan baku penyusunnya; jika tidak, potong produk langsung)
      const defaultWarehouse = await tx.warehouse.findFirst({
        where: { companyId: session.companyId, isDefault: true },
      });

      if (defaultWarehouse) {
        const recipes = channelSettings.recipes ?? {};
        const unitConversions = channelSettings.unitConversions ?? {};

        // Kumpulkan total pengurangan per productId agar 1 bahan yang dipakai beberapa menu terakumulasi rapi
        const deductions = new Map<string, number>();
        for (const item of processedItems) {
          const recipe = recipes[item.productId];
          if (recipe && recipe.length > 0) {
            for (const ing of recipe) {
              const deductQty = item.qty * (Number(ing.qtyPerPortion) || 0);
              if (ing.ingredientProductId && deductQty > 0) {
                deductions.set(ing.ingredientProductId, (deductions.get(ing.ingredientProductId) || 0) + deductQty);
              }
            }
          } else if (item.trackInventory) {
            deductions.set(item.productId, (deductions.get(item.productId) || 0) + item.qty);
          }
        }

        if (deductions.size > 0) {
          const deductIds = Array.from(deductions.keys());
          const [deductProducts, existingStocks] = await Promise.all([
            tx.product.findMany({
              where: { id: { in: deductIds }, companyId: session.companyId },
              select: { id: true, trackInventory: true, buyPrice: true },
            }),
            tx.warehouseStock.findMany({
              where: { warehouseId: defaultWarehouse.id, productId: { in: deductIds } },
              select: { productId: true, avgCost: true },
            }),
          ]);
          const deductProdMap = new Map(deductProducts.map((p) => [p.id, p]));
          const stockCostMap = new Map(existingStocks.map((s) => [s.productId, Number(s.avgCost)]));

          let totalCogsAmount = 0;

          for (const [prodId, qtyOut] of deductions.entries()) {
            const prodInfo = deductProdMap.get(prodId);
            if (!prodInfo || !prodInfo.trackInventory) continue;

            const conv = unitConversions[prodId];
            const fallbackUnitCost =
              conv && conv.conversionFactor > 0
                ? Number(prodInfo.buyPrice) / conv.conversionFactor
                : Number(prodInfo.buyPrice);
            const unitCost = stockCostMap.get(prodId) ?? fallbackUnitCost;
            totalCogsAmount += qtyOut * unitCost;

            await tx.warehouseStock.upsert({
              where: { warehouseId_productId: { warehouseId: defaultWarehouse.id, productId: prodId } },
              update: { qtyOnHand: { decrement: qtyOut } },
              create: { warehouseId: defaultWarehouse.id, productId: prodId, qtyOnHand: -qtyOut, avgCost: unitCost },
            });
            await tx.stockMovement.create({
              data: {
                warehouseId: defaultWarehouse.id,
                productId: prodId,
                sourceType: "SALE",
                sourceId: txInvoiceId,
                qtyOut,
                unitCost,
              },
            });
          }

          const roundedCogs = Math.round(totalCogsAmount * 100) / 100;
          if (roundedCogs > 0 && cogsAccountId && inventoryAccountId) {
            await createBalancedJournal({
              companyId: session.companyId,
              transDate: now,
              memo: `HPP Kasir ${txOrderNo} (${txInvoiceNo})`,
              sourceType: "SALE",
              sourceId: txInvoiceId,
              lines: [
                {
                  accountId: cogsAccountId,
                  debit: roundedCogs,
                  credit: 0,
                  description: `HPP Penjualan Kasir ${txOrderNo}`,
                },
                {
                  accountId: inventoryAccountId,
                  debit: 0,
                  credit: roundedCogs,
                  description: `Persediaan Keluar Kasir ${txOrderNo}`,
                },
              ],
            }, tx);
          }
        }
      }

      const transactionContact = await tx.contact.findFirst({
        where: { id: targetContactId, companyId: session.companyId },
        select: { name: true },
      });
      await tx.posTransaction.create({
        data: {
          companyId: session.companyId,
          transactionNo: txOrderNo,
          invoiceId: txInvoiceId,
          shiftId: activeShift.id,
          cashierId: session.userId,
          cashierName: session.name,
          channelId,
          channelName: channel,
          contactName: transactionContact?.name ?? channel,
          transDate: now,
          subtotal: grossSubtotal,
          discountTotal: totalMerchantDiscount,
          commissionAmount,
          fixedFeeAmount,
          deliverySubsidy: deliverySubsidyAmount,
          grandTotal: finalGrandTotal,
          paymentMethod: isOnlineChannel ? channel : paymentMethod,
          cashAccountId: isOnlineChannel ? null : cashAccountId,
          cashAccountName: isOnlineChannel ? null : cashAccountName,
          itemsJson: JSON.stringify(processedItems.map(({ productId, description, qty, unitPrice, lineTotal }) => ({ productId, description, qty, unitPrice, lineTotal }))),
          notes: typeof notes === "string" && notes.trim() ? notes.trim() : null,
          clientMutationId: mutationId ?? undefined,
        },
      });

      return {
        targetInvoiceId: txInvoiceId,
        targetInvoiceNo: txInvoiceNo,
        posOrderNo: txOrderNo,
        targetInvoiceCreatedAt: txInvoiceCreatedAt,
      };
      });
    const {
      targetInvoiceId,
      targetInvoiceNo,
      posOrderNo,
      targetInvoiceCreatedAt,
    } = transactionResult;

    const changeAmount = Math.max(0, (Number(tenderedAmount) || 0) - finalGrandTotal);

    return NextResponse.json({
      success: true,
      invoice: {
        id: targetInvoiceId,
        invoiceNo: targetInvoiceNo,
        transactionNo: posOrderNo,
        recapInvoiceNo: isOnlineChannel ? targetInvoiceNo : undefined,
        isOnlineRecap: isOnlineChannel,
        grandTotal: finalGrandTotal,
        netRevenue,
        commissionAmount,
        fixedFeeAmount,
        paymentMethod,
        tenderedAmount: Number(tenderedAmount) || finalGrandTotal,
        changeAmount,
        createdAt: targetInvoiceCreatedAt,
      },
    });
  } catch (err: unknown) {
    console.error("[POST /api/pos/checkout]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal memproses transaksi kasir." },
      { status: 500 }
    );
  } finally {
    if (checkoutLease) {
      if (d1) {
        await executeD1Statement(
          d1,
          `UPDATE "CashierShift" SET "checkoutLeaseId"=NULL,"checkoutLeaseUntil"=NULL WHERE "id"=? AND "checkoutLeaseId"=?`,
          [checkoutLease.shiftId, checkoutLease.leaseId],
          "Gagal melepas kunci checkout POS.",
        ).catch((error: unknown) => console.error("POS checkout lease release failed:", error));
      } else {
        await prisma.cashierShift.updateMany({
          where: { id: checkoutLease.shiftId, checkoutLeaseId: checkoutLease.leaseId },
          data: { checkoutLeaseId: null, checkoutLeaseUntil: null },
        }).catch((error: unknown) => console.error("POS checkout lease release failed:", error));
      }
    }
  }
}
