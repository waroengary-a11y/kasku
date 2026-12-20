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
} from "@/lib/permissions";

// Data awal halaman app versi statis (Cloudflare Pages, migrasi tahap 2:
// kasir, pesanan masuk, beranda). Satu request menggantikan render SSR
// pembungkus halaman Worker: query-nya MENIRU PERSIS
// src/app/kasir/page.tsx, src/app/pesanan-masuk/page.tsx, dan gerbang
// sesi/izin src/app/home/page.tsx. Angka beranda kasir sendiri tetap
// dari GET /api/pos/home (sumber APK), dashboard owner dari
// GET /api/dashboard — endpoint ini hanya sesi + company + data awal
// layar kasir/pesanan. Kontrak API lama tidak berubah; APK tidak
// memakai endpoint ini. Nol tulisan (GET murni).

const SCREENS = ["kasir", "pesanan-masuk", "home"] as const;
type Screen = (typeof SCREENS)[number];

export async function GET(request: Request) {
  try {
    const screenParam = new URL(request.url).searchParams.get("screen");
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
