import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getProductImagesBucket } from "@/lib/product-images";
import { getPublicSelfOrderCompany } from "@/lib/self-order";

// GET /api/self-order/image/[productId] — PUBLIK.
// Foto hanya untuk produk isSold=true milik tenant publik; produk
// company lain / tidak dijual / tanpa foto = 404.
export async function GET(
  _request: Request,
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

    const bucket = await getProductImagesBucket();
    if (!bucket) return NextResponse.json({ error: "Foto tidak ditemukan." }, { status: 404 });
    const object = await bucket.get(product.imageKey);
    if (!object) return NextResponse.json({ error: "Foto tidak ditemukan." }, { status: 404 });

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("Content-Type", object.httpMetadata?.contentType || "application/octet-stream");
    headers.set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400");
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(object.body, { headers });
  } catch (err) {
    console.error("[GET /api/self-order/image/[productId]]", err);
    return NextResponse.json({ error: "Gagal memuat foto produk." }, { status: 500 });
  }
}
