import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getProductImagesBucket, imageContentType } from "@/lib/product-images";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const product = await prisma.product.findFirst({
      where: { id, companyId: session.companyId },
      select: { imageKey: true },
    });
    if (!product?.imageKey) return NextResponse.json({ error: "Foto tidak ditemukan." }, { status: 404 });

    // URL foto kasir selalu membawa ?v=imageKey (PosClient), jadi
    // isinya tidak pernah berubah untuk URL yang sama: immutable
    // 1 tahun + ETag/304. Tanpa ini tiap muat ulang kasir sesudah
    // 1 jam menarik ulang semua foto (1 query D1 + 1 baca R2/foto).
    const etag = `"${product.imageKey}"`;
    const cacheControl = "private, max-age=31536000, immutable";
    if (request.headers.get("if-none-match") === etag) {
      return new Response(null, {
        status: 304,
        headers: { ETag: etag, "Cache-Control": cacheControl },
      });
    }

    const bucket = await getProductImagesBucket();
    if (!bucket) return NextResponse.json({ error: "Penyimpanan foto belum tersambung." }, { status: 503 });
    const object = await bucket.get(product.imageKey);
    if (!object) return NextResponse.json({ error: "Foto tidak ditemukan di penyimpanan." }, { status: 404 });

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("Content-Type", object.httpMetadata?.contentType || "application/octet-stream");
    headers.set("Cache-Control", cacheControl);
    headers.set("ETag", etag);
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(object.body, { headers });
  } catch (err) {
    console.error("[GET /api/products/[id]/image]", err);
    return NextResponse.json({ error: "Gagal memuat foto produk." }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const product = await prisma.product.findFirst({
    where: { id, companyId: session.companyId },
    select: { id: true, imageKey: true },
  });
  if (!product) return NextResponse.json({ error: "Produk tidak ditemukan." }, { status: 404 });

  const bucket = await getProductImagesBucket();
  if (!bucket) return NextResponse.json({ error: "Bucket R2 belum tersedia. Hubungkan binding PRODUCT_IMAGES." }, { status: 503 });

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Pilih file foto terlebih dahulu." }, { status: 400 });
    if (file.size === 0 || file.size > MAX_IMAGE_BYTES) {
      return NextResponse.json({ error: "Ukuran foto harus antara 1 byte dan 5 MB." }, { status: 400 });
    }
    const contentType = imageContentType(file);
    if (!contentType) return NextResponse.json({ error: "Format foto yang didukung: JPG, PNG, WebP, dan AVIF." }, { status: 400 });

    const extension = contentType.split("/")[1].replace("jpeg", "jpg");
    const imageKey = `${session.companyId}/${product.id}/${crypto.randomUUID()}.${extension}`;
    await bucket.put(imageKey, await file.arrayBuffer(), {
      httpMetadata: { contentType, cacheControl: "private, max-age=300" },
    });

    try {
      await prisma.product.update({ where: { id: product.id }, data: { imageKey } });
    } catch (error) {
      await bucket.delete(imageKey).catch(() => undefined);
      throw error;
    }

    if (product.imageKey) await bucket.delete(product.imageKey).catch((error: unknown) => console.error("Old product image cleanup failed:", error));
    return NextResponse.json({ imageKey });
  } catch (error) {
    console.error("Product image upload error:", error);
    return NextResponse.json({ error: "Gagal mengunggah foto. Coba lagi." }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const product = await prisma.product.findFirst({
    where: { id, companyId: session.companyId },
    select: { id: true, imageKey: true },
  });
  if (!product) return NextResponse.json({ error: "Produk tidak ditemukan." }, { status: 404 });
  if (!product.imageKey) return NextResponse.json({ ok: true });

  const bucket = await getProductImagesBucket();
  if (!bucket) return NextResponse.json({ error: "Penyimpanan foto belum tersambung." }, { status: 503 });
  await bucket.delete(product.imageKey);
  await prisma.product.update({ where: { id: product.id }, data: { imageKey: null } });
  return NextResponse.json({ ok: true });
}
