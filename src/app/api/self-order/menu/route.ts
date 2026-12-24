import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { getProductVariantGroups, isProductVisibleInChannel, resolveChannelPrice } from "@/lib/channel-settings";
import {
  getPublicSelfOrderCompany,
  productImageVersion,
  getResolvedSelfOrderLocation,
  isSelfOrderQrisAvailable,
} from "@/lib/self-order";

// GET /api/self-order/menu — PUBLIK (tanpa login).
// Hanya data jualan tenant publik: nama/alamat/telepon toko + link
// Google Maps (alamat tampil owner, fallback alamat company profile;
// link owner, fallback pencarian nama + alamat), kategori, dan
// produk isSold=true dengan harga offline ter-resolve. TIDAK ada
// buyPrice/HPP/stok/resep/komisi di respons ini.
export async function GET() {
  try {
    const company = await getPublicSelfOrderCompany();
    if (!company) {
      return NextResponse.json({ error: "Toko belum tersedia." }, { status: 404 });
    }

    const [settings, products, categories, qrisAvailable, location] = await Promise.all([
      getChannelSettings(company.id),
      prisma.product.findMany({
        where: { companyId: company.id, isSold: true },
        select: {
          id: true,
          name: true,
          categoryId: true,
          sellPrice: true,
          imageKey: true,
          category: { select: { id: true, name: true } },
        },
        orderBy: { name: "asc" },
      }),
      prisma.productCategory.findMany({
        where: { companyId: company.id },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      isSelfOrderQrisAvailable(company.id),
      getResolvedSelfOrderLocation({
        companyId: company.id,
        companyName: company.name,
        companyAddress: company.address,
      }),
    ]);

    type MenuProductRow = {
      id: string;
      name: string;
      categoryId: string | null;
      sellPrice: unknown;
      imageKey: string | null;
      category: { id: string; name: string } | null;
    };
    type MenuCategoryRow = { id: string; name: string };
    // Self order mengikuti visibilitas Offline (Pusat Harga): menu yang
    // disembunyikan di Offline tidak dikirim ke menu publik sama sekali.
    const visibleProducts = products.filter((p: MenuProductRow) =>
      isProductVisibleInChannel(settings, p.id, "offline")
    );
    const usedCategoryIds = new Set(
      visibleProducts
        .map((p: MenuProductRow) => p.categoryId)
        .filter((id: string | null): id is string => Boolean(id))
    );

    return NextResponse.json(
      {
        company: {
          name: company.name,
          address: location.address,
          phone: company.phone,
          mapsUrl: location.mapsUrl,
        },
        // Hanya kategori yang punya produk dijual, supaya tab menu tidak kosong.
        categories: categories.filter((c: MenuCategoryRow) => usedCategoryIds.has(c.id)),
        products: visibleProducts.map((product: MenuProductRow) => {
          const resolved = resolveChannelPrice(
            Math.round(Number(product.sellPrice) || 0),
            product.id,
            "offline",
            settings
          );
          return {
            id: product.id,
            name: product.name,
            categoryId: product.categoryId,
            categoryName: product.category?.name ?? null,
            hasImage: Boolean(product.imageKey),
            imageVersion: product.imageKey ? productImageVersion(product.imageKey) : null,
            price: Math.round(resolved.price),
            payPrice: Math.round(resolved.payPrice),
            upPrice: Math.round(resolved.upPrice),
            originalPrice: Math.round(resolved.originalPrice),
            hasPromoStrike: resolved.hasPromoStrike,
            autoDiscountRp: Math.round(resolved.autoDiscountRp),
            variantGroups: getProductVariantGroups(product.id, settings, "offline").map((group) => ({
              id: group.id,
              name: group.name,
              selectionType: group.selectionType,
              required: Boolean(group.required),
              options: group.options.map((option) => ({
                id: option.id,
                name: option.name,
                extraPrice: Math.max(0, Math.round(Number(option.extraPrice) || 0)),
              })),
            })),
          };
        }),
        qrisAvailable,
      },
      // Menu publik boleh di-cache browser/CDN 30 detik (hemat D1 tiap
      // pengunjung); perubahan harga/menu tampil maks telat 30 detik,
      // stale-while-revalidate memberi respons lama sambil refresh.
      { headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=120" } }
    );
  } catch (err) {
    console.error("[GET /api/self-order/menu]", err);
    return NextResponse.json({ error: "Gagal memuat menu." }, { status: 500 });
  }
}
