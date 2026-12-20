import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getProductImagesBucket } from "@/lib/product-images";
import { getPublicSelfOrderCompany, productImageVersion } from "@/lib/self-order";

// GET /api/self-order/image/[productId] — PUBLIK.
// Foto hanya untuk produk isSold=true milik tenant publik; produk
// company lain / tidak dijual / tanpa foto = 404.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ productId: string }> }
) {
  try {
    const company = await getPublicSelfOrderCompany();
    if (!company) return NextResponse.json({ error: "Foto tidak ditemukan." }, { status: 404 });

    const { productId } = await params;
    const product = await prisma.product.findFirst({
      where: { id: productId, companyId: company.id, isSold: true },
      select: { imageKey: true },
    });
    if (!product?.imageKey) {
      return NextResponse.json({ error: "Foto tidak ditemukan." }, { status: 404 });
    }

    // ETag dari versi imageKey: revalidasi browser/CDN dijawab 304
    // tanpa membaca R2. URL berversi (?v= dari menu) boleh immutable
    // 1 tahun karena foto baru = versi baru = URL baru; URL tanpa
    // versi tetap 1 jam seperti sebelumnya.
    const etag = `"${productImageVersion(product.imageKey)}"`;
    const versioned = new URL(request.url).searchParams.has("v");
    const cacheControl = versioned
      ? "public, max-age=31536000, immutable"
      : "public, max-age=3600, stale-while-revalidate=86400";
    if (request.headers.get("if-none-match") === etag) {
      return new Response(null, {
        status: 304,
        headers: { ETag: etag, "Cache-Control": cacheControl },
      });
    }

    const bucket = await getProductImagesBucket();
    if (!bucket) return NextResponse.json({ error: "Foto tidak ditemukan." }, { status: 404 });
    const object = await bucket.get(product.imageKey);
    if (!object) return NextResponse.json({ error: "Foto tidak ditemukan." }, { status: 404 });

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("Content-Type", object.httpMetadata?.contentType || "application/octet-stream");
    headers.set("Cache-Control", cacheControl);
    headers.set("ETag", etag);
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(object.body, { headers });
  } catch (err) {
    console.error("[GET /api/self-order/image/[productId]]", err);
    return NextResponse.json({ error: "Gagal memuat foto produk." }, { status: 500 });
  }
}
