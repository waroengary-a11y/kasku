import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getCashBankAccountsWithBalance } from "@/lib/accounting";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { CHANNEL_IDS } from "@/lib/channel-settings";
import {
  getFirstAllowedPage,
  hasPagePermission,
  parseEmployeeSalesChannels,
  type PagePermission,
} from "@/lib/permissions";
import { getOwnOpenShiftCashAccount } from "@/lib/pos-shift";
import { getRecentCashierShifts } from "@/lib/cashier-shifts";

// Data awal halaman app versi statis (Cloudflare Pages, migrasi tahap 2:
// kasir, pesanan masuk, beranda; tahap 3: pembelian, biaya, penjualan
// termasuk buat/detail/edit, kehadiran, riwayat-shift). Satu request
// menggantikan render SSR pembungkus halaman Worker: query-nya MENIRU
// PERSIS halaman Worker yang bersangkutan dan gerbang sesi/izinnya.
// Angka beranda kasir sendiri tetap
// dari GET /api/pos/home (sumber APK), dashboard owner dari
// GET /api/dashboard — endpoint ini hanya sesi + company + data awal
// layar kasir/pesanan. Kontrak API lama tidak berubah; APK tidak
// memakai endpoint ini. Nol tulisan (GET murni).

const SCREENS = [
  "kasir",
  "pesanan-masuk",
  "home",
  "pembelian",
  "pembelian-buat",
  "pembelian-detail",
  "pembelian-edit",
  "biaya",
  "biaya-buat",
  "biaya-detail",
  "biaya-edit",
  "penjualan",
  "penjualan-buat",
  "penjualan-detail",
  "penjualan-edit",
  "kehadiran",
  "riwayat-shift",
] as const;
type Screen = (typeof SCREENS)[number];

// Izin halaman tahap 3, sama persis requirePageSession(...) di halaman
// Worker masing-masing.
const SCREEN_PERMISSION: Partial<Record<Screen, PagePermission>> = {
  pembelian: "purchases",
  "pembelian-buat": "purchases",
  "pembelian-detail": "purchases",
  "pembelian-edit": "purchases",
  biaya: "expenses",
  "biaya-buat": "expenses",
  "biaya-detail": "expenses",
  "biaya-edit": "expenses",
  penjualan: "sales",
  "penjualan-buat": "sales",
  "penjualan-detail": "sales",
  "penjualan-edit": "sales",
  kehadiran: "attendance",
  "riwayat-shift": "shifts",
};

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const screenParam = url.searchParams.get("screen");
    const id = url.searchParams.get("id") || "";
    if (!SCREENS.includes(screenParam as Screen)) {
      return NextResponse.json({ error: "Layar tidak dikenal." }, { status: 400 });
    }
    const screen = screenParam as Screen;

    const session = await getSession();
    if (!session || !session.isActive) {
      return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });
    }
    const isOwner = session.roleName === "Owner";

    // Gerbang izin sama dengan requirePageSession di halaman Worker:
    // kasir + pesanan masuk butuh izin "pos"; /home untuk non-owner
    // butuh "dashboard" atau "pos", selain itu arahkan ke halaman
    // pertama yang diizinkan (client yang melakukan redirect).
    if ((screen === "kasir" || screen === "pesanan-masuk") && !isOwner && !hasPagePermission(session.permissions, "pos")) {
      return NextResponse.json(
        { error: "Tidak memiliki akses Kasir POS.", redirectTo: getFirstAllowedPage(session.permissions) },
        { status: 403 }
      );
    }
    const screenPermission = SCREEN_PERMISSION[screen];
    if (screenPermission && !isOwner && !hasPagePermission(session.permissions, screenPermission)) {
      return NextResponse.json(
        { error: "Tidak memiliki akses halaman ini.", redirectTo: getFirstAllowedPage(session.permissions) },
        { status: 403 }
      );
    }
    if (
      screen === "home" &&
      !isOwner &&
      !hasPagePermission(session.permissions, "dashboard") &&
      !hasPagePermission(session.permissions, "pos")
    ) {
      return NextResponse.json(
        { error: "Tidak memiliki akses Beranda.", redirectTo: getFirstAllowedPage(session.permissions) },
        { status: 403 }
      );
    }

    // select eksplisit TANPA planTier, sama seperti requirePageSession.
    const company = await prisma.company.findUnique({
      where: { id: session.companyId },
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        address: true,
        isDemo: true,
      },
    });
    if (!company) {
      return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });
    }

    const base = {
      screen,
      user: { userId: session.userId, name: session.name, email: session.email },
      company,
      isOwner,
      permissions: session.permissions,
    };

    if (screen === "home") {
      return NextResponse.json(base);
    }

    if (screenPermission) {
      return stage3Bootstrap(screen, id, base, session.userId, isOwner);
    }

    if (screen === "pesanan-masuk") {
      // Sama persis pesanan-masuk/page.tsx: channel settings +
      // ID akun kas/bank urut code (tanpa saldo).
      const [channelSettings, cashAccounts] = await Promise.all([
        getChannelSettings(company.id),
        prisma.account.findMany({
          where: { companyId: company.id, isCashBank: true },
          select: { id: true },
          orderBy: { code: "asc" },
        }),
      ]);
      const mappings = channelSettings.paymentAccountMappings ?? {};
      return NextResponse.json({
        ...base,
        cashAccountIds: cashAccounts.map((a: { id: string }) => a.id),
        tunaiMappingId: mappings.Tunai,
        qrisCashAccountId: mappings.QRIS,
        receiptStore: {
          name: company.name,
          address: company.address,
          phone: company.phone,
        },
      });
    }

    // screen === "kasir": sama persis kasir/page.tsx.
    const allowedSalesChannels = isOwner
      ? [...CHANNEL_IDS]
      : parseEmployeeSalesChannels(session.permissions);
    const [products, categories, channelSettings, cashAccounts] = await Promise.all([
      prisma.product.findMany({
        where: { companyId: company.id, isSold: true },
        include: { category: true },
        orderBy: { name: "asc" },
      }),
      prisma.productCategory.findMany({
        where: { companyId: company.id },
        orderBy: { name: "asc" },
      }),
      getChannelSettings(company.id),
      getCashBankAccountsWithBalance(company.id),
    ]);

    return NextResponse.json({
      ...base,
      products: products.map((p: {
        id: string; imageKey: string | null; sku: string; name: string; unit: string;
        sellPrice: unknown; buyPrice: unknown; categoryId: string | null;
        category: { name: string } | null;
      }) => ({
        id: p.id,
        imageKey: p.imageKey,
        sku: p.sku,
        name: p.name,
        unit: p.unit,
        sellPrice: Number(p.sellPrice),
        buyPrice: Number(p.buyPrice),
        categoryId: p.categoryId,
        categoryName: p.category?.name || "Lainnya",
      })),
      categories: categories.map((c: { id: string; name: string }) => ({ id: c.id, name: c.name })),
      cashAccounts,
      channelSettings,
      allowedSalesChannels,
    });
  } catch (err) {
    console.error("[GET /api/app/bootstrap]", err);
    return NextResponse.json({ error: "Gagal memuat data awal." }, { status: 500 });
  }
}

// ---------------------------------------------------------------------
// Tahap 3: pembelian, biaya, penjualan (daftar/buat/detail/edit),
// kehadiran, riwayat-shift. Setiap cabang meniru query + pemetaan
// props halaman Worker-nya persis; tanggal "hari ini"/jatuh tempo
// dihitung di server sama seperti SSR. Detail/edit yang tidak ketemu
// -> 404 (pengganti notFound()).
// ---------------------------------------------------------------------

type BootstrapBase = {
  screen: Screen;
  user: { userId: string; name: string; email: string };
  company: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    isDemo: boolean;
  };
  isOwner: boolean;
  permissions: string;
};

function notFound() {
  return NextResponse.json({ error: "Data tidak ditemukan." }, { status: 404 });
}

function previewNumber(
  seq: { prefix: string; nextNumber: number; padding: number } | null,
  fallback: string
) {
  return seq
    ? `${seq.prefix}${String(seq.nextNumber).padStart(seq.padding, "0")}`
    : fallback;
}

function todayAndDue() {
  const today = new Date();
  const due = new Date(today);
  due.setDate(due.getDate() + 30);
  return {
    initialTransDate: today.toISOString().slice(0, 10),
    initialDueDate: due.toISOString().slice(0, 10),
    initialDate: today.toISOString().slice(0, 10),
  };
}

type Allocation = {
  id: string;
  allocatedAmount: unknown;
  payment: {
    id: string;
    paymentNo: string;
    paymentDate: Date;
    amount: unknown;
    method: string;
  };
};

function mapPayments(allocations: Allocation[]) {
  return allocations.map((a) => ({
    id: a.id,
    allocatedAmount: Number(a.allocatedAmount),
    payment: {
      id: a.payment.id,
      paymentNo: a.payment.paymentNo,
      paymentDate: a.payment.paymentDate.toISOString(),
      amount: Number(a.payment.amount),
      method: a.payment.method,
    },
  }));
}

async function stage3Bootstrap(
  screen: Screen,
  id: string,
  base: BootstrapBase,
  userId: string,
  isOwner: boolean
) {
  const companyId = base.company.id;
  const shiftCashAccount = () =>
    isOwner ? Promise.resolve(null) : getOwnOpenShiftCashAccount(companyId, userId);

  if (screen === "kehadiran" || screen === "riwayat-shift") {
    const shifts = await getRecentCashierShifts(companyId);
    return NextResponse.json({ ...base, shifts });
  }

  if (screen === "pembelian") {
    const invoices = await prisma.purchaseInvoice.findMany({
      where: { companyId },
      include: { contact: { select: { id: true, name: true } } },
      orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
      take: 100,
    });
    const itemCounts = invoices.length
      ? await prisma.purchaseInvoiceItem.groupBy({
          by: ["purchaseInvoiceId"],
          where: { purchaseInvoiceId: { in: invoices.map((i: { id: string }) => i.id) } },
          _count: { _all: true },
        })
      : [];
    const itemCountById = new Map(
      itemCounts.map((r: { purchaseInvoiceId: string; _count: { _all: number } }) => [
        r.purchaseInvoiceId,
        r._count._all,
      ])
    );
    return NextResponse.json({
      ...base,
      invoices: invoices.map((inv: {
        id: string; billNo: string; transDate: Date; dueDate: Date; status: string;
        grandTotal: unknown; balanceDue: unknown;
        contact: { id: string; name: string } | null;
      }) => ({
        id: inv.id,
        billNo: inv.billNo,
        transDate: inv.transDate.toISOString(),
        dueDate: inv.dueDate.toISOString(),
        status: inv.status,
        grandTotal: Number(inv.grandTotal),
        balanceDue: Number(inv.balanceDue),
        contact: inv.contact,
        itemCount: itemCountById.get(inv.id) ?? 0,
      })),
    });
  }

  if (screen === "biaya") {
    const expenses = await prisma.expense.findMany({
      where: { companyId },
      include: { contact: { select: { id: true, name: true } } },
      orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
      take: 100,
    });
    return NextResponse.json({
      ...base,
      expenses: expenses.map((e: {
        id: string; expenseNo: string; transDate: Date; status: string;
        grandTotal: unknown; paidAmount: unknown;
        contact: { id: string; name: string } | null;
      }) => ({
        id: e.id,
        expenseNo: e.expenseNo,
        transDate: e.transDate.toISOString(),
        status: e.status,
        grandTotal: Number(e.grandTotal),
        paidAmount: Number(e.paidAmount),
        contact: e.contact,
      })),
    });
  }

  if (screen === "penjualan") {
    const invoices = await prisma.salesInvoice.findMany({
      where: { companyId },
      include: { contact: { select: { id: true, name: true } } },
      orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
      take: 100,
    });
    const itemCounts = invoices.length
      ? await prisma.salesInvoiceItem.groupBy({
          by: ["salesInvoiceId"],
          where: { salesInvoiceId: { in: invoices.map((i: { id: string }) => i.id) } },
          _count: { _all: true },
        })
      : [];
    const itemCountById = new Map(
      itemCounts.map((r: { salesInvoiceId: string; _count: { _all: number } }) => [
        r.salesInvoiceId,
        r._count._all,
      ])
    );
    return NextResponse.json({
      ...base,
      invoices: invoices.map((invoice: {
        id: string; invoiceNo: string; transDate: Date; dueDate: Date; status: string;
        grandTotal: unknown; balanceDue: unknown;
        contact: { id: string; name: string } | null;
      }) => ({
        id: invoice.id,
        invoiceNo: invoice.invoiceNo,
        transDate: invoice.transDate.toISOString(),
        dueDate: invoice.dueDate.toISOString(),
        status: invoice.status,
        grandTotal: Number(invoice.grandTotal),
        balanceDue: Number(invoice.balanceDue),
        contact: invoice.contact,
        itemCount: itemCountById.get(invoice.id) ?? 0,
      })),
    });
  }

  if (screen === "pembelian-buat" || screen === "pembelian-edit") {
    const [bill, seq, contacts, products, terms, taxes, channelSettings] =
      await Promise.all([
        screen === "pembelian-edit"
          ? prisma.purchaseInvoice.findFirst({
              where: { id, companyId },
              include: { items: true },
            })
          : Promise.resolve(null),
        screen === "pembelian-buat"
          ? prisma.numberSequence.findUnique({
              where: { companyId_docType: { companyId, docType: "BILL" } },
            })
          : Promise.resolve(null),
        prisma.contact.findMany({
          where: { companyId, type: { contains: "vendor" } },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
        prisma.product.findMany({
          where: { companyId, isPurchased: true },
          select: { id: true, sku: true, name: true, unit: true, buyPrice: true },
          orderBy: { name: "asc" },
        }),
        prisma.paymentTerm.findMany({ where: { companyId }, orderBy: { days: "asc" } }),
        prisma.tax.findMany({ where: { companyId }, orderBy: { rate: "asc" } }),
        getChannelSettings(companyId),
      ]);
    if (screen === "pembelian-edit" && !bill) return notFound();

    const common = {
      ...base,
      contacts,
      products: products.map((p: { buyPrice: unknown }) => ({
        ...p,
        buyPrice: Number(p.buyPrice),
      })),
      terms: terms.map((t: { id: string; name: string; days: number }) => ({
        id: t.id,
        name: t.name,
        days: t.days,
      })),
      taxes: taxes.map((t: { id: string; name: string; rate: unknown }) => ({
        id: t.id,
        name: t.name,
        rate: Number(t.rate),
      })),
      unitConversions: channelSettings.unitConversions ?? {},
      shiftCashAccount: await shiftCashAccount(),
    };

    if (screen === "pembelian-buat") {
      const { initialTransDate, initialDueDate } = todayAndDue();
      return NextResponse.json({
        ...common,
        mode: "create",
        initialNo: previewNumber(seq, "BILL-0001"),
        initialContactId: "",
        initialTransDate,
        initialDueDate,
      });
    }

    const subtotal = Number(bill.subtotal);
    const taxTotal = Number(bill.taxTotal);
    const grandTotal = Number(bill.grandTotal);
    const computedDiscount = Math.max(0, subtotal + taxTotal - grandTotal);
    return NextResponse.json({
      ...common,
      mode: "edit",
      billId: bill.id,
      initialNo: bill.billNo,
      initialContactId: bill.contactId,
      initialTransDate: bill.transDate.toISOString().slice(0, 10),
      initialDueDate: bill.dueDate.toISOString().slice(0, 10),
      initialItems: bill.items.map((it: {
        productId: string | null; description: string; qty: unknown;
        unitCost: unknown; taxRate: unknown;
      }) => {
        const product = products.find((p: { id: string }) => p.id === it.productId);
        const conversion = it.productId
          ? channelSettings.unitConversions?.[it.productId]
          : undefined;
        return {
          productId: it.productId || "",
          description: it.description,
          qty: String(Number(it.qty)),
          unit: conversion?.purchaseUnit || product?.unit || "pcs",
          unitCost: String(Number(it.unitCost)),
          taxRate: String(Number(it.taxRate)),
        };
      }),
      initialExtras: {
        extraDiscountType: "rp",
        extraDiscountValue: String(computedDiscount),
        shippingFee: "0",
        transactionFee: "0",
        withholdings: [],
        downPayment: String(Number(bill.paidAmount) || 0),
      },
    });
  }

  if (screen === "pembelian-detail") {
    const [bill, allocations, cashAccounts] = await Promise.all([
      prisma.purchaseInvoice.findFirst({
        where: { id, companyId },
        include: { contact: true, items: true },
      }),
      prisma.paymentAllocation.findMany({
        where: { targetType: "PURCHASE_INVOICE", targetId: id },
        include: { payment: true },
        orderBy: { payment: { paymentDate: "desc" } },
      }),
      getCashBankAccountsWithBalance(companyId),
    ]);
    if (!bill) return notFound();
    return NextResponse.json({
      ...base,
      bill: {
        id: bill.id,
        billNo: bill.billNo,
        transDate: bill.transDate.toISOString(),
        dueDate: bill.dueDate.toISOString(),
        status: bill.status,
        subtotal: Number(bill.subtotal),
        taxTotal: Number(bill.taxTotal),
        grandTotal: Number(bill.grandTotal),
        paidAmount: Number(bill.paidAmount),
        balanceDue: Number(bill.balanceDue),
        contact: bill.contact,
        items: bill.items.map((it: {
          id: string; description: string; qty: unknown; unitCost: unknown;
          taxRate: unknown; lineTotal: unknown;
        }) => ({
          id: it.id,
          description: it.description,
          qty: Number(it.qty),
          unitCost: Number(it.unitCost),
          taxRate: Number(it.taxRate),
          lineTotal: Number(it.lineTotal),
        })),
      },
      payments: mapPayments(allocations),
      cashAccounts,
      initialDate: todayAndDue().initialDate,
      shiftCashAccount: await shiftCashAccount(),
    });
  }

  if (screen === "biaya-buat" || screen === "biaya-edit") {
    const [expense, seq, contacts, expenseAccounts, cashAccounts] =
      await Promise.all([
        screen === "biaya-edit"
          ? prisma.expense.findFirst({
              where: { id, companyId },
              include: { items: true },
            })
          : Promise.resolve(null),
        screen === "biaya-buat"
          ? prisma.numberSequence.findUnique({
              where: { companyId_docType: { companyId, docType: "EXP" } },
            })
          : Promise.resolve(null),
        prisma.contact.findMany({
          where: { companyId },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
        prisma.account.findMany({
          where: { companyId, category: { in: ["expense", "cogs"] } },
          select: { id: true, code: true, name: true },
          orderBy: { code: "asc" },
        }),
        getCashBankAccountsWithBalance(companyId),
      ]);
    if (screen === "biaya-edit" && !expense) return notFound();

    const common = {
      ...base,
      contacts,
      expenseAccounts,
      cashAccounts,
      shiftCashAccount: await shiftCashAccount(),
    };

    if (screen === "biaya-buat") {
      const { initialTransDate, initialDueDate } = todayAndDue();
      return NextResponse.json({
        ...common,
        mode: "create",
        initialNo: previewNumber(seq, "EXP-0001"),
        initialContactId: "",
        initialTransDate,
        initialDueDate,
      });
    }

    return NextResponse.json({
      ...common,
      mode: "edit",
      expenseId: expense.id,
      initialNo: expense.expenseNo,
      initialContactId: expense.contactId || "",
      initialTransDate: expense.transDate.toISOString().slice(0, 10),
      initialDueDate: expense.dueDate
        ? expense.dueDate.toISOString().slice(0, 10)
        : expense.transDate.toISOString().slice(0, 10),
      initialItems: expense.items.map((it: {
        accountId: string; description: string; amount: unknown;
      }) => ({
        accountId: it.accountId,
        description: it.description,
        amount: String(Number(it.amount)),
      })),
    });
  }

  if (screen === "biaya-detail") {
    const [expense, allocations, cashAccounts, accounts] = await Promise.all([
      prisma.expense.findFirst({
        where: { id, companyId },
        include: { contact: { select: { id: true, name: true } }, items: true },
      }),
      prisma.paymentAllocation.findMany({
        where: { targetType: "EXPENSE", targetId: id },
        include: { payment: true },
        orderBy: { payment: { paymentDate: "desc" } },
      }),
      getCashBankAccountsWithBalance(companyId),
      prisma.account.findMany({
        where: { companyId },
        select: { id: true, code: true, name: true },
      }),
    ]);
    if (!expense) return notFound();
    const accMap = new Map(
      accounts.map((a: { id: string; code: string; name: string }) => [
        a.id,
        `${a.code} — ${a.name}`,
      ])
    );
    return NextResponse.json({
      ...base,
      expense: {
        id: expense.id,
        expenseNo: expense.expenseNo,
        transDate: expense.transDate.toISOString(),
        dueDate: expense.dueDate ? expense.dueDate.toISOString() : null,
        status: expense.status,
        grandTotal: Number(expense.grandTotal),
        paidAmount: Number(expense.paidAmount),
        contact: expense.contact,
        items: expense.items.map((it: {
          id: string; accountId: string; description: string; amount: unknown;
        }) => ({
          id: it.id,
          accountName: accMap.get(it.accountId) || "Akun Biaya",
          description: it.description,
          amount: Number(it.amount),
        })),
      },
      payments: mapPayments(allocations),
      cashAccounts,
      initialDate: todayAndDue().initialDate,
      shiftCashAccount: await shiftCashAccount(),
    });
  }

  if (screen === "penjualan-buat" || screen === "penjualan-edit") {
    const [invoice, seq, contacts, products, terms, taxes] = await Promise.all([
      screen === "penjualan-edit"
        ? prisma.salesInvoice.findFirst({
            where: { id, companyId },
            include: { items: true },
          })
        : Promise.resolve(null),
      screen === "penjualan-buat"
        ? prisma.numberSequence.findUnique({
            where: { companyId_docType: { companyId, docType: "INV" } },
          })
        : Promise.resolve(null),
      prisma.contact.findMany({
        where: { companyId, type: { contains: "customer" } },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      prisma.product.findMany({
        where: { companyId, isSold: true },
        select: { id: true, sku: true, barcode: true, name: true, unit: true, sellPrice: true },
        orderBy: { name: "asc" },
      }),
      prisma.paymentTerm.findMany({ where: { companyId }, orderBy: { days: "asc" } }),
      prisma.tax.findMany({ where: { companyId }, orderBy: { rate: "asc" } }),
    ]);
    if (screen === "penjualan-edit" && !invoice) return notFound();

    const common = {
      ...base,
      contacts,
      products: products.map((p: { sellPrice: unknown }) => ({
        ...p,
        sellPrice: Number(p.sellPrice),
      })),
      terms: terms.map((t: { id: string; name: string; days: number }) => ({
        id: t.id,
        name: t.name,
        days: t.days,
      })),
      taxes: taxes.map((t: { id: string; name: string; rate: unknown }) => ({
        id: t.id,
        name: t.name,
        rate: Number(t.rate),
      })),
    };

    if (screen === "penjualan-buat") {
      const { initialTransDate, initialDueDate } = todayAndDue();
      return NextResponse.json({
        ...common,
        mode: "create",
        initialNo: previewNumber(seq, "INV-0001"),
        initialContactId: "",
        initialTransDate,
        initialDueDate,
      });
    }

    const subtotal = Number(invoice.subtotal);
    const taxTotal = Number(invoice.taxTotal);
    const grandTotal = Number(invoice.grandTotal);
    const discountTotal = Number(invoice.discountTotal);
    const computedDiscount =
      Math.max(0, subtotal + taxTotal - grandTotal) || discountTotal;
    return NextResponse.json({
      ...common,
      mode: "edit",
      invoiceId: invoice.id,
      initialNo: invoice.invoiceNo,
      initialContactId: invoice.contactId,
      initialTransDate: invoice.transDate.toISOString().slice(0, 10),
      initialDueDate: invoice.dueDate.toISOString().slice(0, 10),
      initialNotes: invoice.notes || "",
      initialItems: invoice.items.map((it: {
        productId: string | null; description: string; qty: unknown;
        unitPrice: unknown; taxRate: unknown;
      }) => ({
        productId: it.productId || "",
        description: it.description,
        qty: String(Number(it.qty)),
        unit: "pcs",
        discountPct: "0",
        unitPrice: String(Number(it.unitPrice)),
        taxRate: String(Number(it.taxRate)),
      })),
      initialExtras: {
        extraDiscountType: "rp",
        extraDiscountValue: String(computedDiscount),
        shippingFee: "0",
        transactionFee: "0",
        withholdings: [],
        downPayment: String(Number(invoice.paidAmount) || 0),
      },
    });
  }

  // screen === "penjualan-detail"
  const [invoice, allocations, cashAccounts] = await Promise.all([
    prisma.salesInvoice.findFirst({
      where: { id, companyId },
      include: { contact: true, items: true },
    }),
    prisma.paymentAllocation.findMany({
      where: { targetType: "SALES_INVOICE", targetId: id },
      include: { payment: true },
      orderBy: { payment: { paymentDate: "desc" } },
    }),
    getCashBankAccountsWithBalance(companyId),
  ]);
  if (!invoice) return notFound();
  return NextResponse.json({
    ...base,
    invoice: {
      id: invoice.id,
      invoiceNo: invoice.invoiceNo,
      transDate: invoice.transDate.toISOString(),
      dueDate: invoice.dueDate.toISOString(),
      status: invoice.status,
      subtotal: Number(invoice.subtotal),
      taxTotal: Number(invoice.taxTotal),
      grandTotal: Number(invoice.grandTotal),
      paidAmount: Number(invoice.paidAmount),
      balanceDue: Number(invoice.balanceDue),
      notes: invoice.notes,
      contact: invoice.contact,
      items: invoice.items.map((it: {
        id: string; description: string; qty: unknown; unitPrice: unknown;
        taxRate: unknown; lineTotal: unknown;
      }) => ({
        id: it.id,
        description: it.description,
        qty: Number(it.qty),
        unitPrice: Number(it.unitPrice),
        taxRate: Number(it.taxRate),
        lineTotal: Number(it.lineTotal),
      })),
    },
    payments: mapPayments(allocations),
    cashAccounts,
    initialDate: todayAndDue().initialDate,
  });
}
