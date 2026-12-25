import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getCashBankAccountsWithBalance } from "@/lib/accounting";
import { getCashAccountDetailData, getCashBankPageData } from "@/lib/cash-bank";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { CHANNEL_IDS } from "@/lib/channel-settings";
import {
  getFirstAllowedPage,
  hasPagePermission,
  parseEmployeeSalesChannels,
  type PagePermission,
} from "@/lib/permissions";
import { getOwnOpenShiftCashAccount } from "@/lib/pos-shift";
import { getSalesGroups, normalizeSalesGroupDate } from "@/lib/sales-groups";
import { getOverview } from "@/lib/overview";
import { getFlowDoc, getFlowFormOptions, listFlowDocs } from "@/lib/document-flow";
import { FLOW_KINDS, type FlowKind } from "@/lib/document-flow-core";
import { getDocumentExtras, getDocumentExtrasMap, getDocumentTags } from "@/lib/document-extras";
import {
  getDeductionAccounts,
  getPaymentExtrasMap,
  getPaymentTags,
  previewNextPaymentNo,
} from "@/lib/payment-extras";
import { getRecentCashierShifts } from "@/lib/cashier-shifts";
import { getTrialBalance } from "@/lib/accounting";
import { getLatestPurchaseCostsByProduct, getLatestPurchaseCostsByStock, stockCostKey } from "@/lib/stock-cost";
import { resolveStockUnitCost } from "@/lib/recipe-expansion";
import {
  DEFAULT_EMPLOYEE_PERMISSIONS,
  parsePermissionMap,
} from "@/lib/permissions";
import { userAgent } from "next/server";

// Data awal halaman app versi statis (Cloudflare Pages, migrasi tahap 2:
// kasir, pesanan masuk, beranda; tahap 3: pembelian, biaya, penjualan
// termasuk buat/detail/edit, kehadiran, riwayat-shift; tahap 4:
// laporan + sub-laporan, produk, pusat-harga, resep, pengaturan +
// promo + pemetaan + karyawan, kontak, inventori, kas-bank + detail,
// jurnal, konversi, perusahaan, akun, penggajian). Satu request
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
  "pembelian-overview",
  "pembelian-buat",
  "pembelian-detail",
  "pembelian-edit",
  "biaya",
  "biaya-buat",
  "biaya-detail",
  "biaya-edit",
  "penjualan",
  "penjualan-overview",
  "penjualan-buat",
  "penjualan-detail",
  "penjualan-edit",
  "kehadiran",
  "riwayat-shift",
  "laporan",
  "laporan-pembelian-per-item",
  "laporan-pembelian-per-vendor",
  "laporan-penjualan-per-item",
  "laporan-penjualan-per-pelanggan",
  "produk",
  "pusat-harga",
  "resep",
  "pengaturan",
  "pengaturan-promo",
  "pengaturan-pemetaan-pembayaran",
  "pengaturan-karyawan",
  "kontak",
  "inventori",
  "kas-bank",
  "kas-bank-detail",
  "jurnal",
  "konversi",
  "perusahaan",
  "akun",
  "penggajian",
  "dokumen-penawaran",
  "dokumen-penawaran-buat",
  "dokumen-penawaran-detail",
  "dokumen-penawaran-edit",
  "dokumen-pemesanan",
  "dokumen-pemesanan-buat",
  "dokumen-pemesanan-detail",
  "dokumen-pemesanan-edit",
  "dokumen-pengiriman",
  "dokumen-pengiriman-buat",
  "dokumen-pengiriman-detail",
  "dokumen-pengiriman-edit",
  "dokumen-pesanan-pembelian",
  "dokumen-pesanan-pembelian-buat",
  "dokumen-pesanan-pembelian-detail",
  "dokumen-pesanan-pembelian-edit",
  "dokumen-pengiriman-pembelian",
  "dokumen-pengiriman-pembelian-buat",
  "dokumen-pengiriman-pembelian-detail",
  "dokumen-pengiriman-pembelian-edit",
] as const;
type Screen = (typeof SCREENS)[number];

// Izin halaman tahap 3, sama persis requirePageSession(...) di halaman
// Worker masing-masing.
const SCREEN_PERMISSION: Partial<Record<Screen, PagePermission>> = {
  pembelian: "purchases",
  "pembelian-overview": "purchases",
  "pembelian-buat": "purchases",
  "pembelian-detail": "purchases",
  "pembelian-edit": "purchases",
  biaya: "expenses",
  "biaya-buat": "expenses",
  "biaya-detail": "expenses",
  "biaya-edit": "expenses",
  penjualan: "sales",
  "penjualan-overview": "sales",
  "penjualan-buat": "sales",
  "penjualan-detail": "sales",
  "penjualan-edit": "sales",
  kehadiran: "attendance",
  "riwayat-shift": "shifts",
  laporan: "reports",
  "laporan-pembelian-per-item": "reports",
  "laporan-pembelian-per-vendor": "reports",
  "laporan-penjualan-per-item": "reports",
  "laporan-penjualan-per-pelanggan": "reports",
  produk: "products",
  "pusat-harga": "products",
  resep: "recipes",
  pengaturan: "settings",
  "pengaturan-promo": "channelSettings",
  "pengaturan-pemetaan-pembayaran": "paymentMapping",
  kontak: "contacts",
  inventori: "inventory",
  "kas-bank": "cashBank",
  "kas-bank-detail": "cashBank",
  jurnal: "journals",
  konversi: "conversions",
  perusahaan: "companies",
  akun: "accounts",
  penggajian: "payroll",
  "dokumen-penawaran": "sales",
  "dokumen-penawaran-buat": "sales",
  "dokumen-penawaran-detail": "sales",
  "dokumen-penawaran-edit": "sales",
  "dokumen-pemesanan": "sales",
  "dokumen-pemesanan-buat": "sales",
  "dokumen-pemesanan-detail": "sales",
  "dokumen-pemesanan-edit": "sales",
  "dokumen-pengiriman": "sales",
  "dokumen-pengiriman-buat": "sales",
  "dokumen-pengiriman-detail": "sales",
  "dokumen-pengiriman-edit": "sales",
  "dokumen-pesanan-pembelian": "purchases",
  "dokumen-pesanan-pembelian-buat": "purchases",
  "dokumen-pesanan-pembelian-detail": "purchases",
  "dokumen-pesanan-pembelian-edit": "purchases",
  "dokumen-pengiriman-pembelian": "purchases",
  "dokumen-pengiriman-pembelian-buat": "purchases",
  "dokumen-pengiriman-pembelian-detail": "purchases",
  "dokumen-pengiriman-pembelian-edit": "purchases",
};

// Screen tahap 4 yang datanya di stage4Bootstrap; sub-laporan +
// penggajian base saja (client fetch API sendiri / stub).
const STAGE4_SCREENS = new Set<Screen>([
  "laporan", "produk", "pusat-harga", "resep", "pengaturan",
  "pengaturan-promo", "pengaturan-pemetaan-pembayaran",
  "pengaturan-karyawan", "kontak", "inventori", "kas-bank",
  "kas-bank-detail", "jurnal", "konversi", "perusahaan", "akun",
]);
const BASE_ONLY_SCREENS = new Set<Screen>([
  "laporan-pembelian-per-item", "laporan-pembelian-per-vendor",
  "laporan-penjualan-per-item", "laporan-penjualan-per-pelanggan",
  "penggajian",
]);

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const screenParam = url.searchParams.get("screen");
    const id = url.searchParams.get("id") || "";
    if (!SCREENS.includes(screenParam as Screen)) {
      // screens = jumlah layar yang dikenal build Worker ini; bila Pages
      // lebih baru dari Worker, angka ini lebih kecil dari daftar client
      // dan langsung menunjukkan build Worker tertinggal.
      return NextResponse.json(
        { error: "Layar tidak dikenal.", screens: SCREENS.length },
        { status: 400 }
      );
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
    // Karyawan owner-only persis halaman Worker: non-owner -> /home,
    // bukan halaman pertama yang diizinkan.
    if (screen === "pengaturan-karyawan" && !isOwner) {
      return NextResponse.json(
        { error: "Halaman karyawan khusus owner.", redirectTo: "/home" },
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
      // isMobileView dari UA request, persis cabang owner SSR /home
      // (mobile/tablet = mobile, selain itu desktop). UA diteruskan
      // apa adanya oleh proxy Pages Function.
      const deviceType = userAgent({ headers: request.headers }).device.type;
      return NextResponse.json({
        ...base,
        isMobileView: deviceType === "mobile" || deviceType === "tablet",
      });
    }

    if (BASE_ONLY_SCREENS.has(screen)) {
      return NextResponse.json(base);
    }
    if (STAGE4_SCREENS.has(screen)) {
      return stage4Bootstrap(screen, id, base, session.userId);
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

async function mapPayments(allocations: Allocation[]) {
  const extras = await getPaymentExtrasMap(allocations.map((a) => a.payment.id));
  return allocations.map((a) => {
    const extra = extras.get(a.payment.id);
    return {
      id: a.id,
      allocatedAmount: Number(a.allocatedAmount),
      payment: {
        id: a.payment.id,
        paymentNo: a.payment.paymentNo,
        paymentDate: a.payment.paymentDate.toISOString(),
        amount: Number(a.payment.amount),
        method: a.payment.method,
        reference: extra?.reference ?? null,
        tag: extra?.tag ?? null,
        deductionAmount: extra?.deductionAmount ?? 0,
        attachmentName: extra?.attachmentName ?? null,
      },
    };
  });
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

  // Dokumen alur (Penawaran/Pemesanan/Pengiriman/Pesanan Pembelian/
  // Pengiriman Pembelian): screen dokumen-<kind>[-buat|-detail|-edit],
  // props sama persis halaman Worker-nya.
  if (screen.startsWith("dokumen-")) {
    const rest = screen.slice("dokumen-".length);
    const kind = FLOW_KINDS.find(
      (k) => rest === k || rest.startsWith(`${k}-`),
    ) as FlowKind | undefined;
    if (!kind) return notFound();
    const mode = rest === kind ? "list" : rest.slice(kind.length + 1);
    if (mode === "list") {
      return NextResponse.json({ ...base, docs: await listFlowDocs(companyId, kind) });
    }
    if (mode === "buat") {
      return NextResponse.json({
        ...base,
        options: await getFlowFormOptions(companyId, kind),
        initialTransDate: new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10),
      });
    }
    const doc = await getFlowDoc(companyId, kind, id);
    if (!doc) return notFound();
    if (mode === "detail") {
      return NextResponse.json({ ...base, doc });
    }
    return NextResponse.json({
      ...base,
      doc,
      options: await getFlowFormOptions(companyId, kind),
      initialTransDate: doc.transDate.slice(0, 10),
    });
  }

  if (screen === "kehadiran" || screen === "riwayat-shift") {
    const shifts = await getRecentCashierShifts(companyId);
    return NextResponse.json({ ...base, shifts });
  }

  if (screen === "pembelian-overview" || screen === "penjualan-overview") {
    return NextResponse.json({
      ...base,
      overview: await getOverview(companyId, screen === "penjualan-overview" ? "sales" : "purchases"),
    });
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
    const docExtras = await getDocumentExtrasMap("PurchaseInvoice", invoices.map((i: { id: string }) => i.id));
    return NextResponse.json({
      ...base,
      invoices: invoices.map((inv: {
        id: string; billNo: string; transDate: Date; dueDate: Date; status: string;
        grandTotal: unknown; balanceDue: unknown;
        contact: { id: string; name: string } | null;
      }) => ({
        id: inv.id,
        billNo: inv.billNo,
        reference: docExtras.get(inv.id)?.reference ?? null,
        tag: docExtras.get(inv.id)?.tag ?? null,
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
    const docExtras = await getDocumentExtrasMap("Expense", expenses.map((e: { id: string }) => e.id));
    return NextResponse.json({
      ...base,
      expenses: expenses.map((e: {
        id: string; expenseNo: string; transDate: Date; dueDate: Date | null; status: string;
        grandTotal: unknown; paidAmount: unknown;
        contact: { id: string; name: string } | null;
      }) => ({
        id: e.id,
        expenseNo: e.expenseNo,
        reference: docExtras.get(e.id)?.reference ?? null,
        tag: docExtras.get(e.id)?.tag ?? null,
        transDate: e.transDate.toISOString(),
        dueDate: e.dueDate ? e.dueDate.toISOString() : null,
        status: e.status,
        grandTotal: Number(e.grandTotal),
        paidAmount: Number(e.paidAmount),
        contact: e.contact,
      })),
    });
  }

  if (screen === "penjualan") {
    const salesGroups = await getSalesGroups(companyId, normalizeSalesGroupDate(null));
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
    const docExtras = await getDocumentExtrasMap("SalesInvoice", invoices.map((i: { id: string }) => i.id));
    return NextResponse.json({
      ...base,
      initialSalesGroups: salesGroups,
      invoices: invoices.map((invoice: {
        id: string; invoiceNo: string; transDate: Date; dueDate: Date; status: string;
        grandTotal: unknown; balanceDue: unknown;
        contact: { id: string; name: string } | null;
      }) => ({
        id: invoice.id,
        invoiceNo: invoice.invoiceNo,
        reference: docExtras.get(invoice.id)?.reference ?? null,
        tag: docExtras.get(invoice.id)?.tag ?? null,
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
      documentTags: await getDocumentTags("PurchaseInvoice", companyId),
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

    if (!bill) return notFound();
    const subtotal = Number(bill.subtotal);
    const taxTotal = Number(bill.taxTotal);
    const grandTotal = Number(bill.grandTotal);
    const computedDiscount = Math.max(0, subtotal + taxTotal - grandTotal);
    return NextResponse.json({
      ...common,
      mode: "edit",
      billId: bill.id,
      initialReference: (await getDocumentExtras("PurchaseInvoice", bill.id)).reference || "",
      initialTag: (await getDocumentExtras("PurchaseInvoice", bill.id)).tag || "",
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
        reference: (await getDocumentExtras("PurchaseInvoice", bill.id)).reference,
        tag: (await getDocumentExtras("PurchaseInvoice", bill.id)).tag,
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
      payments: await mapPayments(allocations),
      cashAccounts,
      initialDate: todayAndDue().initialDate,
      nextPaymentNo: await previewNextPaymentNo(companyId),
      deductionAccounts: await getDeductionAccounts(companyId, "OUT"),
      paymentTags: await getPaymentTags(companyId),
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
      documentTags: await getDocumentTags("Expense", companyId),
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

    if (!expense) return notFound();
    return NextResponse.json({
      ...common,
      mode: "edit",
      expenseId: expense.id,
      initialReference: (await getDocumentExtras("Expense", expense.id)).reference || "",
      initialTag: (await getDocumentExtras("Expense", expense.id)).tag || "",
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
        reference: (await getDocumentExtras("Expense", expense.id)).reference,
        tag: (await getDocumentExtras("Expense", expense.id)).tag,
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
      payments: await mapPayments(allocations),
      cashAccounts,
      initialDate: todayAndDue().initialDate,
      nextPaymentNo: await previewNextPaymentNo(companyId),
      deductionAccounts: await getDeductionAccounts(companyId, "OUT"),
      paymentTags: await getPaymentTags(companyId),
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
      documentTags: await getDocumentTags("SalesInvoice", companyId),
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

    if (!invoice) return notFound();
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
      initialReference: (await getDocumentExtras("SalesInvoice", invoice.id)).reference || "",
      initialTag: (await getDocumentExtras("SalesInvoice", invoice.id)).tag || "",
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
      reference: (await getDocumentExtras("SalesInvoice", invoice.id)).reference,
      tag: (await getDocumentExtras("SalesInvoice", invoice.id)).tag,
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
    payments: await mapPayments(allocations),
    cashAccounts,
    initialDate: todayAndDue().initialDate,
    nextPaymentNo: await previewNextPaymentNo(companyId),
    deductionAccounts: await getDeductionAccounts(companyId, "IN"),
    paymentTags: await getPaymentTags(companyId),
  });
}

// ---------------------------------------------------------------------
// Tahap 4: laporan, produk, pusat-harga, resep, pengaturan (+promo,
// pemetaan, karyawan), kontak, inventori, kas-bank (+detail),
// jurnal, konversi, perusahaan, akun. Setiap cabang meniru query +
// pemetaan props halaman Worker-nya persis, termasuk definisi
// latestPurchaseCosts yang BERBEDA antara pusat-harga (seluruh
// riwayat PURCHASE, unitCost 0 ikut) dan resep/konversi (helper
// window SQL, hanya > 0). getTrialBalance bisa menulis snapshot
// cache saldo (sama seperti SSR) — bukan tulisan bisnis.
// ---------------------------------------------------------------------

type StockRow = { productId: string; avgCost: unknown; qtyOnHand: unknown };

function stockAvgCostsOf(stocks: StockRow[]) {
  const stockAvgCosts: Record<string, number> = {};
  for (const s of stocks) {
    const avg = Number(s.avgCost);
    if (avg > 0 && (!stockAvgCosts[s.productId] || Number(s.qtyOnHand) > 0)) {
      stockAvgCosts[s.productId] = avg;
    }
  }
  return stockAvgCosts;
}

async function stage4Bootstrap(
  screen: Screen,
  id: string,
  base: BootstrapBase,
  userId: string
) {
  const companyId = base.company.id;

  if (screen === "laporan") {
    const { rows, sumTrialDebit, sumTrialCredit } = await getTrialBalance(companyId);
    const latestLines = await prisma.journalLine.findMany({
      where: { journalEntry: { companyId, status: "POSTED" } },
      select: {
        id: true,
        accountId: true,
        description: true,
        debit: true,
        credit: true,
        journalEntry: { select: { entryNo: true, transDate: true, memo: true } },
        contact: { select: { name: true } },
      },
      orderBy: [{ journalEntry: { transDate: "desc" } }, { journalEntry: { createdAt: "desc" } }],
      take: 500,
    });
    const lines = [...latestLines].reverse();
    const linesByAccount = new Map<string, typeof lines>();
    for (const l of lines) {
      const arr = linesByAccount.get(l.accountId);
      if (arr) arr.push(l);
      else linesByAccount.set(l.accountId, [l]);
    }
    const ledgers = rows.map(
      (acc: { id: string; code: string; name: string; normalBalance: string; endingBalance: number }) => {
        const accLines = linesByAccount.get(acc.id) ?? [];
        const signed = (d: number, c: number) => (acc.normalBalance === "DEBIT" ? d - c : c - d);
        const shownNet = accLines.reduce((sum, l) => sum + signed(Number(l.debit), Number(l.credit)), 0);
        let running = acc.endingBalance - shownNet;
        const movements = accLines.map((l) => {
          const d = Number(l.debit);
          const c = Number(l.credit);
          running += signed(d, c);
          return {
            id: l.id,
            entryNo: l.journalEntry.entryNo,
            transDate: l.journalEntry.transDate.toISOString(),
            memo: l.journalEntry.memo,
            description: l.description,
            contactName: l.contact?.name ?? null,
            debit: d,
            credit: c,
            balance: running,
          };
        });
        return {
          account: { id: acc.id, code: acc.code, name: acc.name, normalBalance: acc.normalBalance },
          endingBalance: running,
          movements,
        };
      }
    );
    return NextResponse.json({ ...base, trialRows: rows, sumTrialDebit, sumTrialCredit, ledgers });
  }

  if (screen === "produk") {
    const [products, categories, accounts, channelSettings] = await Promise.all([
      prisma.product.findMany({ where: { companyId }, include: { category: true }, orderBy: { name: "asc" } }),
      prisma.productCategory.findMany({ where: { companyId }, orderBy: { name: "asc" } }),
      prisma.account.findMany({
        where: { companyId },
        select: { id: true, code: true, name: true, category: true },
        orderBy: { code: "asc" },
      }),
      getChannelSettings(companyId),
    ]);
    return NextResponse.json({
      ...base,
      initialProducts: products.map((p: {
        id: string; imageKey: string | null; sku: string; barcode: string | null; name: string;
        type: string; unit: string; buyPrice: unknown; sellPrice: unknown; isPurchased: boolean;
        isSold: boolean; trackInventory: boolean; purchaseAccountId: string | null;
        salesAccountId: string | null; categoryId: string | null;
        category: { id: string; companyId: string; name: string } | null;
      }) => ({
        id: p.id, imageKey: p.imageKey, sku: p.sku, barcode: p.barcode, name: p.name,
        type: p.type, unit: p.unit, buyPrice: Number(p.buyPrice), sellPrice: Number(p.sellPrice),
        isPurchased: p.isPurchased, isSold: p.isSold, trackInventory: p.trackInventory,
        purchaseAccountId: p.purchaseAccountId, salesAccountId: p.salesAccountId,
        categoryId: p.categoryId, category: p.category,
      })),
      initialCategories: categories,
      accounts,
      initialUnitConversions: channelSettings.unitConversions ?? {},
      initialRecipes: channelSettings.recipes ?? {},
      initialUpPrices: channelSettings.upPrices ?? {},
    });
  }

  if (screen === "pusat-harga" || screen === "resep" || screen === "konversi") {
    const [products, channelSettings, stocks, latestPurchases] = await Promise.all([
      prisma.product.findMany({ where: { companyId }, orderBy: { name: "asc" } }),
      getChannelSettings(companyId),
      prisma.warehouseStock.findMany({
        where: { warehouse: { companyId } },
        select: { productId: true, avgCost: true, qtyOnHand: true },
      }),
      screen === "pusat-harga"
        ? prisma.stockMovement.findMany({
            where: { sourceType: "PURCHASE", product: { companyId } },
            orderBy: { movementDate: "desc" },
            select: { productId: true, unitCost: true },
          })
        : getLatestPurchaseCostsByProduct(companyId),
    ]);
    const stockAvgCosts = stockAvgCostsOf(stocks);
    let latestPurchaseCosts: Record<string, number>;
    if (screen === "pusat-harga") {
      latestPurchaseCosts = {};
      for (const movement of latestPurchases as Array<{ productId: string; unitCost: unknown }>) {
        if (!(movement.productId in latestPurchaseCosts)) {
          latestPurchaseCosts[movement.productId] = Number(movement.unitCost);
        }
      }
    } else {
      latestPurchaseCosts = Object.fromEntries(latestPurchases as Map<string, number>);
    }
    type P = {
      id: string; name: string; sku: string; unit: string; buyPrice: unknown;
      sellPrice: unknown; isPurchased: boolean; isSold: boolean;
      trackInventory: boolean; categoryId: string | null;
    };
    if (screen === "pusat-harga") {
      return NextResponse.json({
        ...base,
        initialProducts: (products as P[]).map((p) => ({
          id: p.id, name: p.name, sku: p.sku, unit: p.unit,
          buyPrice: Number(p.buyPrice), sellPrice: Number(p.sellPrice),
          isPurchased: p.isPurchased, isSold: p.isSold,
          trackInventory: p.trackInventory, categoryId: p.categoryId,
        })),
        initialRecipes: channelSettings.recipes ?? {},
        initialUnitConversions: channelSettings.unitConversions ?? {},
        initialUpPrices: channelSettings.upPrices ?? {},
        initialProductChannelVisibility: channelSettings.productChannelVisibility ?? {},
        initialStrikePromos: channelSettings.strikePromos ?? {},
        stockAvgCosts,
        latestPurchaseCosts,
      });
    }
    if (screen === "resep") {
      return NextResponse.json({
        ...base,
        initialProducts: (products as P[]).map((p) => ({
          id: p.id, name: p.name, unit: p.unit,
          buyPrice: Number(p.buyPrice), sellPrice: Number(p.sellPrice),
          isPurchased: p.isPurchased, isSold: p.isSold,
          trackInventory: p.trackInventory, categoryId: p.categoryId,
        })),
        initialRecipes: channelSettings.recipes ?? {},
        initialUnitConversions: channelSettings.unitConversions ?? {},
        stockAvgCosts,
        latestPurchaseCosts,
      });
    }
    return NextResponse.json({
      ...base,
      initialProducts: (products as P[]).map((p) => ({
        id: p.id, name: p.name, unit: p.unit,
        buyPrice: Number(p.buyPrice),
        isPurchased: p.isPurchased, trackInventory: p.trackInventory,
      })),
      initialUnitConversions: channelSettings.unitConversions ?? {},
      stockAvgCosts,
      latestPurchaseCosts,
    });
  }

  if (screen === "pengaturan") {
    const [fullCompany, currentUser] = await Promise.all([
      prisma.company.findUniqueOrThrow({
        where: { id: companyId },
        include: {
          numberSequences: true,
          taxes: true,
          paymentTerms: true,
          accountMappings: { include: { account: true } },
        },
      }),
      prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } }),
    ]);
    return NextResponse.json({
      ...base,
      settingsUser: {
        name: currentUser?.name || base.user.name,
        email: currentUser?.email || base.user.email,
      },
      settingsCompany: {
        name: fullCompany.name,
        npwp: fullCompany.npwp,
        phone: fullCompany.phone,
        email: fullCompany.email,
        address: fullCompany.address,
        lockDate: fullCompany.lockDate ? fullCompany.lockDate.toISOString() : null,
        numberSequences: fullCompany.numberSequences.map((s: { docType: string; prefix: string; nextNumber: number }) => ({
          docType: s.docType, prefix: s.prefix, nextNumber: s.nextNumber,
        })),
        taxes: fullCompany.taxes.map((t: { id: string; name: string; rate: unknown; type: string }) => ({
          id: t.id, name: t.name, rate: Number(t.rate), type: t.type,
        })),
        paymentTerms: fullCompany.paymentTerms.map((p: { id: string; name: string; days: number }) => ({
          id: p.id, name: p.name, days: p.days,
        })),
        accountMappings: fullCompany.accountMappings.map((m: { mappingKey: string; account: { code: string; name: string } }) => ({
          mappingKey: m.mappingKey,
          account: { code: m.account.code, name: m.account.name },
        })),
      },
    });
  }

  if (screen === "pengaturan-promo") {
    const [products, settings] = await Promise.all([
      prisma.product.findMany({
        where: { companyId, isSold: true },
        include: { category: true },
        orderBy: { name: "asc" },
      }),
      getChannelSettings(companyId),
    ]);
    // initialSettings WAJIB payload penuh: client menyimpan POST
    // seluruh objek; irisan akan menghapus recipes/konversi/dll.
    return NextResponse.json({
      ...base,
      initialSettings: settings,
      products: products.map((p: {
        id: string; sku: string; name: string; unit: string;
        sellPrice: unknown; buyPrice: unknown; category: { name: string } | null;
      }) => ({
        id: p.id, sku: p.sku, name: p.name, unit: p.unit,
        sellPrice: Number(p.sellPrice), buyPrice: Number(p.buyPrice),
        categoryName: p.category?.name ?? "Lainnya",
      })),
    });
  }

  if (screen === "pengaturan-pemetaan-pembayaran") {
    const [accounts, settings] = await Promise.all([
      prisma.account.findMany({
        where: { companyId, isCashBank: true },
        orderBy: { code: "asc" },
        select: { id: true, code: true, name: true },
      }),
      getChannelSettings(companyId),
    ]);
    return NextResponse.json({
      ...base,
      accounts,
      initialMappings: settings.paymentAccountMappings ?? {},
    });
  }

  if (screen === "pengaturan-karyawan") {
    const employees = await prisma.companyUser.findMany({
      where: { companyId, role: { name: { startsWith: "Karyawan" } } },
      include: {
        user: { select: { id: true, name: true, email: true, createdAt: true } },
        role: { select: { name: true, permissions: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({
      ...base,
      initialEmployees: employees.map((entry: {
        id: string; isActive: boolean; createdAt: Date;
        role: { name: string; permissions: string };
        user: { id: string; name: string; email: string };
      }) => ({
        membershipId: entry.id,
        isActive: entry.isActive,
        createdAt: entry.createdAt.toISOString(),
        roleName: entry.role.name,
        permissions: { ...DEFAULT_EMPLOYEE_PERMISSIONS, ...parsePermissionMap(entry.role.permissions) },
        salesChannels: parseEmployeeSalesChannels(entry.role.permissions),
        user: { id: entry.user.id, name: entry.user.name, email: entry.user.email },
      })),
    });
  }

  if (screen === "kontak") {
    const contacts = await prisma.contact.findMany({
      where: { companyId },
      orderBy: { name: "asc" },
      take: 200,
    });
    return NextResponse.json({ ...base, initialContacts: contacts });
  }

  if (screen === "inventori") {
    const today = new Date().toISOString().slice(0, 10);
    const [stocks, movements, warehouses, products, channelSettings, latestPurchases] =
      await Promise.all([
        prisma.warehouseStock.findMany({
          where: { warehouse: { companyId }, product: { isPurchased: true } },
          include: {
            warehouse: { select: { id: true, code: true, name: true } },
            product: { select: { id: true, sku: true, name: true, unit: true, buyPrice: true, sellPrice: true } },
          },
          orderBy: [{ product: { name: "asc" } }],
        }),
        prisma.stockMovement.findMany({
          where: { warehouse: { companyId } },
          include: {
            warehouse: { select: { id: true, name: true } },
            product: { select: { id: true, sku: true, name: true, unit: true } },
          },
          orderBy: { movementDate: "desc" },
          take: 50,
        }),
        prisma.warehouse.findMany({
          where: { companyId },
          orderBy: [{ isDefault: "desc" }, { name: "asc" }],
        }),
        prisma.product.findMany({
          where: { companyId, isPurchased: true, trackInventory: true },
          select: { id: true, sku: true, name: true, unit: true, buyPrice: true },
          orderBy: { name: "asc" },
        }),
        getChannelSettings(companyId),
        getLatestPurchaseCostsByStock(companyId),
      ]);
    const displayAvgCost = (
      warehouseId: string,
      productId: string,
      avgCost: number,
      buyPrice?: number | null
    ) =>
      resolveStockUnitCost({
        avgCost,
        latestPurchaseCost: latestPurchases.get(stockCostKey(warehouseId, productId)),
        buyPrice,
        conversionFactor: channelSettings.unitConversions?.[productId]?.conversionFactor,
      });
    const recipeProductIds = new Set(
      Object.keys(channelSettings.recipes ?? {}).filter(
        (rid) => (channelSettings.recipes?.[rid]?.length ?? 0) > 0
      )
    );
    const visibleStocks = stocks.filter((s: { productId: string }) => !recipeProductIds.has(s.productId));
    const visibleProducts = products.filter((p: { id: string }) => !recipeProductIds.has(p.id));
    return NextResponse.json({
      ...base,
      initialStocks: visibleStocks.map((s: {
        id: string; warehouseId: string; productId: string; qtyOnHand: unknown; avgCost: unknown;
        warehouse: { id: string; code: string; name: string };
        product: { id: string; sku: string; name: string; unit: string; buyPrice: unknown; sellPrice: unknown };
      }) => ({
        id: s.id,
        warehouseId: s.warehouseId,
        productId: s.productId,
        qtyOnHand: Number(s.qtyOnHand),
        avgCost: displayAvgCost(s.warehouseId, s.productId, Number(s.avgCost), Number(s.product.buyPrice)),
        warehouse: s.warehouse,
        product: { ...s.product, buyPrice: Number(s.product.buyPrice), sellPrice: Number(s.product.sellPrice) },
      })),
      initialMovements: movements.map((m: {
        id: string; sourceType: string; qtyIn: unknown; qtyOut: unknown; unitCost: unknown;
        movementDate: Date;
        warehouse: { id: string; name: string };
        product: { id: string; sku: string; name: string; unit: string };
      }) => ({
        id: m.id,
        sourceType: m.sourceType,
        qtyIn: Number(m.qtyIn),
        qtyOut: Number(m.qtyOut),
        unitCost: Number(m.unitCost),
        movementDate: m.movementDate.toISOString(),
        warehouse: m.warehouse,
        product: m.product,
      })),
      initialWarehouses: warehouses,
      products: visibleProducts.map((p: { buyPrice: unknown }) => ({ ...p, buyPrice: Number(p.buyPrice) })),
      initialDate: today,
      unitConversions: channelSettings.unitConversions ?? {},
      initialMinStocks: channelSettings.minStocks ?? {},
    });
  }

  if (screen === "kas-bank") {
    // Sama persis kas-bank/page.tsx: akun + saldo saja; mutasi +
    // setoran diambil client dari endpoint movements/deposits.
    const { cashAccounts, allAccounts } = await getCashBankPageData(companyId);
    return NextResponse.json({
      ...base,
      cashAccounts,
      allAccounts,
      initialDate: new Date().toISOString().slice(0, 10),
    });
  }

  if (screen === "kas-bank-detail") {
    // Sama persis kas-bank/[id]/page.tsx: akun + ringkasan saja;
    // mutasi 50/halaman dari endpoint movements.
    const data = await getCashAccountDetailData(companyId, id);
    if (!data) return notFound();
    return NextResponse.json({
      ...base,
      account: data.account,
      cashAccounts: data.cashAccounts,
      allAccounts: data.allAccounts,
      summary: data.summary,
      initialDate: new Date().toISOString().slice(0, 10),
    });
  }

  if (screen === "jurnal") {
    const [journals, accounts, contacts] = await Promise.all([
      prisma.journalEntry.findMany({
        where: { companyId },
        orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
        take: 100,
        include: {
          lines: {
            include: {
              account: { select: { id: true, code: true, name: true } },
              contact: { select: { id: true, name: true } },
            },
          },
        },
      }),
      prisma.account.findMany({
        where: { companyId },
        orderBy: { code: "asc" },
        select: { id: true, code: true, name: true },
      }),
      prisma.contact.findMany({
        where: { companyId },
        orderBy: { name: "asc" },
        select: { id: true, name: true, type: true },
      }),
    ]);
    return NextResponse.json({
      ...base,
      initialJournals: journals.map((j: {
        id: string; entryNo: string; transDate: Date; memo: string; sourceType: string;
        lines: Array<{
          id: string; debit: unknown; credit: unknown; description: string | null;
          account: { id: string; code: string; name: string };
          contact: { id: string; name: string } | null;
        }>;
      }) => ({
        id: j.id,
        entryNo: j.entryNo,
        transDate: j.transDate.toISOString(),
        memo: j.memo,
        sourceType: j.sourceType,
        lines: j.lines.map((l) => ({
          id: l.id,
          debit: Number(l.debit),
          credit: Number(l.credit),
          description: l.description,
          account: l.account,
          contact: l.contact,
        })),
      })),
      accounts,
      contacts,
    });
  }

  if (screen === "perusahaan") {
    const memberships = await prisma.companyUser.findMany({
      where: { userId, isActive: true },
      include: {
        company: { select: { id: true, name: true, isDemo: true, createdAt: true } },
        role: { select: { name: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    return NextResponse.json({
      ...base,
      initialCompanies: memberships.map((m: {
        company: { id: string; name: string; isDemo: boolean; createdAt: Date };
        role: { name: string } | null;
      }) => ({
        id: m.company.id,
        name: m.company.name,
        isDemo: m.company.isDemo,
        createdAt: m.company.createdAt.toISOString(),
        roleName: m.role?.name || "Administrator",
      })),
      initialActiveId: companyId,
    });
  }

  // screen === "akun"
  const { rows } = await getTrialBalance(companyId);
  return NextResponse.json({ ...base, initialAccounts: rows });
}
