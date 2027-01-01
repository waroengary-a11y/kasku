import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createBalancedJournal, getNextDocNumber } from "@/lib/accounting";
import { getChannelSettings, calculateCartNetRevenue, DEFAULT_CHANNEL_SETTINGS } from "@/lib/channel-settings-server";
import { CHANNEL_IDS, CHANNEL_META, findHiddenVariantOptions, type ChannelId } from "@/lib/channel-settings";
import { hasPagePermission, parseEmployeeSalesChannels } from "@/lib/permissions";
import { readIdChunks, executeD1Statement, getD1Database, type D1BatchDatabase } from "@/lib/d1-batch";
import { createPosCheckoutWithD1Batch } from "@/lib/pos-checkout-d1";
import { getOwnActiveShift } from "@/lib/pos-shift";
import { resolvePosTransactionDate } from "@/lib/pos-transaction-date";

interface PosItemInput {
  productId: string;
  qty: number;
  unitPrice: number;
  discountRp?: number;
  discountPct?: number;
  variantsLabel?: string;
  variantOptionIds?: string[];
}

// Satu kaki pembayaran gabungan (multi) dari klien. cashAccountId boleh
// dikosongkan — server menyelesaikannya sendiri (otoritatif): Tunai =
// akun shift kasir / akun pilihan owner, kaki lain = pemetaan metode.
// tenderedAmount hanya bermakna di kaki Tunai (uang diterima).
interface SplitPaymentInput {
  method?: string;
  amount?: number;
  cashAccountId?: string;
  tenderedAmount?: number;
}

// Kaki pembayaran yang sudah diselesaikan server (akun + nama akun terisi).
interface ResolvedPayment {
  method: string;
  amount: number;
  cashAccountId: string;
  cashAccountName: string | null;
  tenderedAmount?: number;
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
    // Role + permissions sudah dibaca sekali di getSession (P1-5): tanpa query ulang.
    if (!session.isActive) return NextResponse.json({ error: "Akun karyawan tidak aktif." }, { status: 403 });
    const isOwner = session.roleName === "Owner";
    if (!isOwner && !hasPagePermission(session.permissions, "pos")) {
      return NextResponse.json({ error: "Akun ini tidak memiliki akses Kasir POS." }, { status: 403 });
    }
    const body = await req.json();
    // `let` (bukan `const`): paymentMethod ditulis ulang menjadi nama
    // metode digabung ("Tunai + QRIS") bila klien mengirim payments.
    let {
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
      payments: rawPayments,
      transDate: requestedTransDate,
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
      // Pembayaran gabungan (multi). Bila tidak ada, pakai cara lama.
      payments?: SplitPaymentInput[];
      // Tanggal transaksi pilihan Owner (YYYY-MM-DD, input susulan).
      // Non-owner mengirim ini ditolak server; masa depan ditolak.
      transDate?: string;
    };

    if (!CHANNEL_IDS.includes(channelId as ChannelId)) {
      return NextResponse.json({ error: "Channel penjualan tidak valid." }, { status: 400 });
    }
    if (!isOwner && !parseEmployeeSalesChannels(session.permissions).includes(channelId as ChannelId)) {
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
        // Pecahan pembayaran (multi) dibaca dari baris Payment yang
        // teralokasi ke faktur ini — satu baris per kaki. Bila tidak
        // ada (channel online / data lama), fallback satu kaki sesuai
        // paymentMethod transaksi. Kembalian TIDAK tersimpan di server
        // (keterbatasan lama yang sama seperti sekarang) → 0; klien
        // memakai payload antreannya sendiri untuk struk bila ada.
        const existingPayments = existing.invoiceId
          ? await prisma.payment.findMany({
              where: {
                companyId: session.companyId,
                allocations: { some: { targetType: "SALES_INVOICE", targetId: existing.invoiceId } },
              },
              select: { method: true, amount: true, cashAccountId: true },
            })
          : [];
        const replayPayments = existingPayments.length > 0
          ? existingPayments.map((p) => ({ method: p.method, amount: Number(p.amount) || 0, cashAccountId: p.cashAccountId }))
          : [{ method: existing.paymentMethod, amount: existingTotal }];
        const replayTunai = replayPayments.find((p) => p.method === "Tunai");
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
            payments: replayPayments,
            tenderedAmount: replayTunai ? replayTunai.amount : existingTotal,
            changeAmount: 0,
            createdAt: existing.createdAt,
          },
        });
      }
    }

    // Tanggal transaksi: default hari ini WIB; Owner boleh memilih
    // tanggal lampau (input susulan), kasir ditolak, masa depan
    // ditolak. Dicek sesudah idempotency supaya replay antrean yang
    // sudah tersimpan tetap kembali apa adanya.
    const resolvedTransDate = resolvePosTransactionDate({
      transDate: requestedTransDate,
      isOwner,
    });
    if (!resolvedTransDate.ok) {
      return NextResponse.json(
        { error: resolvedTransDate.error },
        { status: resolvedTransDate.status },
      );
    }

    // Untuk channel online, akun penerimaan berasal dari pemetaan Piutang Platform.
    const isOnlineChannelEarly = channelId !== "offline";
    let cashAccountId = requestedCashAccountId || "";
    let cashAccountName: string | null = null;
    // Shift milik kasir ini sendiri; kasir lain boleh shift+login
    // bersamaan (23 Des 2026). Owner tanpa shift (shiftId null).
    const activeShift = isOwner ? null : await getOwnActiveShift(session.companyId, session.userId);
    if (!isOwner && (!activeShift || activeShift.status !== "OPEN")) {
      return NextResponse.json({ error: "Buka shift kasir terlebih dahulu sebelum menyimpan transaksi." }, { status: 409 });
    }
    // Aturan Owner vs Kasir (4 Des 2026): owner BOLEH jualan tanpa shift.
    // Owner berjualan paralel dengan shift kasir yang sedang berjalan —
    // transaksinya tercatat dengan shiftId null dan TIDAK masuk hitungan
    // tutup shift kasir (getShiftCashSummary hanya menghitung transaksi
    // dengan shiftId shift itu). Kasir tetap wajib shift OPEN milik sendiri.

    // Pembayaran gabungan (multi) hanya untuk channel offline (Dine In):
    // channel online metodenya memang channel itu sendiri.
    const hasSplitPayments = Array.isArray(rawPayments) && rawPayments.length > 0;
    if (hasSplitPayments && isOnlineChannelEarly) {
      return NextResponse.json({ error: "Pembayaran gabungan hanya untuk Dine In (channel offline)." }, { status: 400 });
    }

    const channelSettings = await getChannelSettings(session.companyId);
    // Kaki yang sudah diselesaikan (null = cara lama satu metode).
    let resolvedPayments: ResolvedPayment[] | null = null;
    if (hasSplitPayments) {
      // Struktur divalidasi di sini; JUMLAH total dicek nanti setelah
      // finalGrandTotal dihitung. Akun tiap kaki diselesaikan server
      // (otoritatif) — kasir Tunai SELALU akun shiftnya; kaki lain ikut
      // pemetaan metode; owner Tunai memakai akun yang dikirim klien.
      const legs = rawPayments as SplitPaymentInput[];
      if (legs.length > POS_PAYMENT_METHODS.length) {
        return NextResponse.json({ error: "Terlalu banyak baris pembayaran gabungan." }, { status: 400 });
      }
      const seenMethods = new Set<string>();
      const legAccountIds: string[] = [];
      for (const leg of legs) {
        const method = typeof leg?.method === "string" ? leg.method : "";
        if (!POS_PAYMENT_METHODS.includes(method as (typeof POS_PAYMENT_METHODS)[number])) {
          return NextResponse.json({ error: "Metode pembayaran POS tidak valid." }, { status: 400 });
        }
        if (seenMethods.has(method)) {
          return NextResponse.json({ error: `Metode ${method} dipakai dua kali. Satu metode satu baris pembayaran.` }, { status: 400 });
        }
        seenMethods.add(method);
        const amount = Number(leg?.amount);
        if (!Number.isInteger(amount) || amount <= 0) {
          return NextResponse.json({ error: `Nominal ${method} harus bilangan bulat lebih dari 0.` }, { status: 400 });
        }
        const tendered = leg?.tenderedAmount;
        if (tendered !== undefined && tendered !== null && (!Number.isInteger(Number(tendered)) || Number(tendered) < 0)) {
          return NextResponse.json({ error: `Uang diterima ${method} tidak valid.` }, { status: 400 });
        }
        if (method !== "Tunai" && tendered !== undefined && tendered !== null && Number(tendered) > 0) {
          return NextResponse.json({ error: "Uang diterima hanya untuk kaki Tunai." }, { status: 400 });
        }
        if (method === "Tunai" && Number(tendered ?? 0) > 0 && Number(tendered) < amount) {
          return NextResponse.json({ error: "Uang diterima Tunai kurang dari nominal Tunai." }, { status: 400 });
        }
        const accountId = method === "Tunai"
          ? activeShift?.cashAccountId ?? requestedCashAccountId ?? channelSettings.paymentAccountMappings?.["Tunai"] ?? ""
          : channelSettings.paymentAccountMappings?.[method] || "";
        if (!accountId) {
          return NextResponse.json({ error: `Akun untuk ${method} belum dipetakan. Minta owner mengaturnya di Pemetaan Pembayaran POS.` }, { status: 400 });
        }
        legAccountIds.push(accountId);
      }
      const legAccountRows = await prisma.account.findMany({
        where: { id: { in: [...new Set(legAccountIds)] }, companyId: session.companyId, isCashBank: true },
        select: { id: true, name: true },
      });
      const legAccountMap = new Map(legAccountRows.map((a) => [a.id, a.name]));
      for (const id of legAccountIds) {
        if (!legAccountMap.has(id)) {
          return NextResponse.json({ error: "Akun penerimaan pembayaran tidak valid. Periksa pemetaan pembayaran POS." }, { status: 400 });
        }
      }
      resolvedPayments = legs.map((leg, i) => ({
        method: String(leg.method),
        amount: Number(leg.amount),
        cashAccountId: legAccountIds[i] ?? "",
        cashAccountName: legAccountMap.get(legAccountIds[i] ?? "") ?? null,
        tenderedAmount:
          leg.method === "Tunai" && leg.tenderedAmount !== undefined && leg.tenderedAmount !== null
            ? Number(leg.tenderedAmount)
            : undefined,
      }));
      // paymentMethod transaksi = nama metode digabung; akun kas
      // transaksi = akun kaki Tunai (dipakai kolom PosTransaction).
      paymentMethod = resolvedPayments.map((l) => l.method).join(" + ");
      const tunaiLeg = resolvedPayments.find((l) => l.method === "Tunai");
      const firstLeg = resolvedPayments[0];
      cashAccountId = (tunaiLeg ?? firstLeg)?.cashAccountId ?? "";
      cashAccountName = (tunaiLeg ?? firstLeg)?.cashAccountName ?? null;
    } else if (!isOnlineChannelEarly) {
      if (!POS_PAYMENT_METHODS.includes(paymentMethod as (typeof POS_PAYMENT_METHODS)[number])) {
        return NextResponse.json({ error: "Metode pembayaran POS tidak valid." }, { status: 400 });
      }
      // Tunai: kasir memakai akun kas shiftnya; owner tanpa shift memakai
      // akun kas yang dikirim klien (pemilih Kas Tunai), lalu pemetaan Tunai.
      // Akun hasil fallback tetap divalidasi isCashBank + companyId di bawah.
      cashAccountId = paymentMethod === "Tunai"
        ? activeShift?.cashAccountId ?? requestedCashAccountId ?? channelSettings.paymentAccountMappings?.["Tunai"] ?? ""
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

    // Lease checkout hanya untuk transaksi di bawah shift kasir: kunci ini
    // mencegah dua checkout bersamaan dalam satu shift. Owner tanpa shift
    // tidak punya shift untuk dikunci — batch D1-nya sendiri sudah atomik
    // per transaksi, jadi lewati akuisisi lease (checkoutLease tetap null
    // dan blok finally di bawah tidak melepas apa-apa).
    const leaseId = crypto.randomUUID();
    const leaseUntil = new Date(Date.now() + 5 * 60 * 1000);
    const leaseNow = new Date();
    const leaseAcquired = !activeShift ? true : d1
      ? (await executeD1Statement(
          d1,
          `UPDATE "CashierShift" SET "checkoutLeaseId"=?,"checkoutLeaseUntil"=? WHERE "id"=? AND "status"='OPEN' AND "registerLockKey"=? AND ("checkoutLeaseId" IS NULL OR "checkoutLeaseUntil"<=?)`,
          [leaseId, leaseUntil.toISOString(), activeShift.id, activeShift.registerLockKey, leaseNow.toISOString()],
          "Gagal mengunci transaksi kasir yang sedang diproses.",
        )).meta?.changes === 1
      : (await prisma.cashierShift.updateMany({
          where: {
            id: activeShift.id,
            status: "OPEN",
            registerLockKey: activeShift.registerLockKey,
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
    if (activeShift) checkoutLease = { shiftId: activeShift.id, leaseId };

    // 1. Kontak pelanggan: untuk channel online pakai nama platform (GoFood/GrabFood/ShopeeFood), offline pakai Pelanggan Umum
    const isOnlineChannel = channelId !== "offline";
    let targetContactId: string = contactId ?? "";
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

    const [mappings, dbProducts] = await Promise.all([
      prisma.accountMapping.findMany({
        where: {
          companyId: session.companyId,
          mappingKey: { in: ["default_sales", "default_cogs", "default_inventory", "default_ar", "platform_receivable"] },
        },
        select: { mappingKey: true, accountId: true },
      }),
      readIdChunks(items.map(i => i.productId), ids => prisma.product.findMany({
        where: { id: { in: ids }, companyId: session.companyId },
        select: { id: true, name: true, sellPrice: true, buyPrice: true, trackInventory: true },
      })),
    ]);

    const getMapping = (key: string) => mappings.find((m: { mappingKey: string; accountId: string }) => m.mappingKey === key)?.accountId;
    const salesAccountId = getMapping("default_sales");
    if (!salesAccountId) {
      return NextResponse.json({ error: "Akun Pendapatan Penjualan (default_sales) belum dikonfigurasi." }, { status: 400 });
    }
    const cogsAccountId = getMapping("default_cogs");
    const inventoryAccountId = getMapping("default_inventory");
    // Untuk channel online: gunakan akun Piutang Platform jika ada, fallback ke akun AR default, lalu akun kas
    const platformReceivableId = getMapping("platform_receivable") ?? getMapping("default_ar") ?? cashAccountId;

    const productMap = new Map(dbProducts.map((p) => [p.id, p]));

    // Variasi yang dikirim harus tampil di channel transaksi ini.
    // Klien lama tanpa variantOptionIds tidak bisa divalidasi di sini
    // (hanya label); klien baru selalu mengirimnya.
    for (const item of items) {
      const prod = productMap.get(item.productId);
      if (!prod || !Array.isArray(item.variantOptionIds)) continue;
      const hidden = findHiddenVariantOptions(
        item.productId,
        channelSettings,
        item.variantOptionIds.filter((v): v is string => typeof v === "string"),
        channelId as ChannelId
      );
      if (hidden.length > 0) {
        return NextResponse.json(
          {
            error: `Variasi "${hidden.map((h) => h.optionName).join(", ")}" pada menu ${(prod as { name: string }).name} tidak tampil di channel ${CHANNEL_META[channelId as ChannelId].name}. Hapus baris itu dari keranjang atau ganti Jenis Pesanan.`,
          },
          { status: 400 }
        );
      }
    }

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
    // `now` = tanggal transaksi (pilihan Owner atau hari ini);
    // createdAt tetap waktu asli input untuk jejak audit.
    const now = resolvedTransDate.date;
    const createdAtReal = new Date();
    const finalGrandTotal = receivedAmount;

    // Total kaki pembayaran gabungan HARUS sama persis dengan tagihan.
    if (resolvedPayments) {
      const legsSum = resolvedPayments.reduce((s, l) => s + l.amount, 0);
      if (Math.round(legsSum) !== Math.round(finalGrandTotal)) {
        return NextResponse.json({ error: `Total pembayaran gabungan (Rp ${Math.round(legsSum).toLocaleString("id-ID")}) tidak sama dengan total tagihan (Rp ${Math.round(finalGrandTotal).toLocaleString("id-ID")}).` }, { status: 400 });
      }
    }

    if (isOnlineChannel && !(platformReceivableId || cashAccountId)) {
      return NextResponse.json({ error: "Akun Piutang Usaha / Kas belum dikonfigurasi." }, { status: 400 });
    }

    const transactionResult = d1
      ? await createPosCheckoutWithD1Batch(d1, {
          companyId: session.companyId,
          cashierId: session.userId,
          cashierName: session.name,
          shiftId: activeShift?.id ?? null,
          contactId: targetContactId,
          channelId,
          channel,
          paymentMethod,
          payments: resolvedPayments ?? undefined,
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
          createdAt: createdAtReal,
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
              createdById: session.userId,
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

        // Offline gabungan: satu baris debit per kaki (akunnya
        // masing-masing), satu baris kredit penjualan penuh — jurnal
        // tetap seimbang karena jumlah kaki = grandTotal.
        const saleLines = resolvedPayments
          ? [
              ...resolvedPayments.map((leg) => ({
                accountId: leg.cashAccountId,
                contactId: targetContactId,
                debit: leg.amount,
                credit: 0,
                description: `Penerimaan Kasir ${txOrderNo} (${leg.method})`,
              })),
              {
                accountId: salesAccountId,
                contactId: targetContactId,
                debit: 0,
                credit: receivedAmount,
                description: `Penjualan Kasir ${txOrderNo}`,
              },
            ]
          : [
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
            ];
        const journal = await createBalancedJournal({
          companyId: session.companyId,
          transDate: now,
          memo: `Kasir [${channel}] ${txOrderNo} (${paymentMethod})`,
          sourceType: "SALE",
          lines: saleLines,
        }, tx);

        const invoice = await tx.salesInvoice.create({
          data: {
            companyId: session.companyId,
            createdById: session.userId,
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

        // Satu baris Payment + alokasi per kaki (gabungan) atau satu
        // baris penuh (cara lama) — keduanya teralokasi ke faktur sama.
        if (resolvedPayments) {
          for (const leg of resolvedPayments) {
            const legPaymentNo = await getNextDocNumber(session.companyId, "PAY", tx);
            await tx.payment.create({
              data: {
                companyId: session.companyId,
                paymentNo: legPaymentNo,
                direction: "IN",
                contactId: targetContactId,
                cashAccountId: leg.cashAccountId,
                paymentDate: now,
                amount: leg.amount,
                method: leg.method,
                journalEntryId: journal.id,
                allocations: {
                  create: {
                    targetType: "SALES_INVOICE",
                    targetId: invoice.id,
                    allocatedAmount: leg.amount,
                  },
                },
              },
            });
          }
        } else {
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
        }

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

        // Kumpulkan total pengurangan per productId agar 1 bahan yang dipakai beberapa menu terakumulasi rapi.
        // Resep bertingkat: bahan yang punya resep sendiri (sub-resep, mis.
        // AYAM GEPREK di dalam paket) ditembus sampai bahan baku aslinya;
        // kemasan/nasi/teh khas paket tetap terpotong sebagai bahan biasa.
        // Set "seen" mencegah lingkaran resep berputar tanpa henti.
        const deductions = new Map<string, number>();
        const expandRecipe = (productId: string, qty: number, seen: Set<string>) => {
          const recipe = recipes[productId];
          if (recipe && recipe.length > 0 && !seen.has(productId)) {
            const nextSeen = new Set(seen).add(productId);
            for (const ing of recipe) {
              const deductQty = qty * (Number(ing.qtyPerPortion) || 0);
              if (ing.ingredientProductId && deductQty > 0) {
                expandRecipe(ing.ingredientProductId, deductQty, nextSeen);
              }
            }
          } else {
            deductions.set(productId, (deductions.get(productId) || 0) + qty);
          }
        };
        for (const item of processedItems) {
          const recipe = recipes[item.productId];
          if (recipe && recipe.length > 0) {
            expandRecipe(item.productId, item.qty, new Set());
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
          shiftId: activeShift?.id ?? null,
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

    // Kembalian hanya dari kaki Tunai (uang diterima − nominal Tunai).
    // Tanpa kaki Tunai (mis. QRIS + Transfer) tidak ada kembalian.
    const responseTunaiLeg = resolvedPayments?.find((l) => l.method === "Tunai");
    const responseTendered = resolvedPayments
      ? responseTunaiLeg
        ? Math.max(responseTunaiLeg.tenderedAmount ?? responseTunaiLeg.amount, 0)
        : finalGrandTotal
      : Number(tenderedAmount) || finalGrandTotal;
    const changeAmount = resolvedPayments
      ? responseTunaiLeg
        ? Math.max(0, (responseTunaiLeg.tenderedAmount ?? responseTunaiLeg.amount) - responseTunaiLeg.amount)
        : 0
      : Math.max(0, (Number(tenderedAmount) || 0) - finalGrandTotal);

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
        ...(resolvedPayments
          ? {
              payments: resolvedPayments.map((l) => ({
                method: l.method,
                amount: l.amount,
                cashAccountId: l.cashAccountId,
                ...(l.method === "Tunai"
                  ? {
                      tenderedAmount: l.tenderedAmount ?? l.amount,
                      changeAmount: Math.max(0, (l.tenderedAmount ?? l.amount) - l.amount),
                    }
                  : {}),
              })),
            }
          : {}),
        tenderedAmount: responseTendered,
        changeAmount,
        transDate: now.toISOString(),
        createdAt: targetInvoiceCreatedAt,
      },
    });
  } catch (err: unknown) {
    console.error("[POST /api/pos/checkout]", err);
    const raw = err instanceof Error ? err.message : "";
    // Kuota D1 habis / batas sementara: jawab 503 + Retry-After supaya
    // APK mengantrekan transaksi Tunai dan mencoba lagi otomatis,
    // bukan menampilkan error mentah. (429 checkout bukan dari aplikasi
    // ini — tidak ada rate limit checkout; 429 datang dari Cloudflare
    // di depan Worker.)
    if (/quota|rate.?limit|too many|exceeded|limit.*(reached|exceeded)/i.test(raw)) {
      return NextResponse.json(
        { error: "Server sedang membatasi permintaan. Transaksi akan dicoba lagi otomatis." },
        { status: 503, headers: { "Retry-After": "60" } }
      );
    }
    return NextResponse.json(
      { error: raw || "Gagal memproses transaksi kasir." },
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
