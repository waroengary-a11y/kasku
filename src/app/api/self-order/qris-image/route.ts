import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getProductImagesBucket, imageContentType } from "@/lib/product-images";
import { getPublicSelfOrderCompany, selfOrderQrisKey } from "@/lib/self-order";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// GET /api/self-order/qris-image — PUBLIK.
// Gambar QRIS statis tenant publik dari R2 key `${companyId}/self-order/qris`.
// 404 bila owner belum mengunggah (atau bucket belum tersambung).
export async function GET() {
  try {
    const company = await getPublicSelfOrderCompany();
    if (!company) return NextResponse.json({ error: "QRIS belum tersedia." }, { status: 404 });

    const bucket = await getProductImagesBucket();
    if (!bucket) return NextResponse.json({ error: "QRIS belum tersedia." }, { status: 404 });
    const object = await bucket.get(selfOrderQrisKey(company.id));
    if (!object) return NextResponse.json({ error: "QRIS belum tersedia." }, { status: 404 });

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("Content-Type", object.httpMetadata?.contentType || "application/octet-stream");
    // QR jarang berubah tapi owner bisa menggantinya: cache pendek saja.
    headers.set("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(object.body, { headers });
  } catch (err) {
    console.error("[GET /api/self-order/qris-image]", err);
    return NextResponse.json({ error: "Gagal memuat gambar QRIS." }, { status: 500 });
  }
}

// POST /api/self-order/qris-image — OWNER saja.
// FormData field "file": gambar JPG/PNG/WebP/AVIF maks 5 MB, disimpan
// ke key tetap company sesi owner (menimpa QR sebelumnya).
// Catatan: yang tampil publik adalah QR milik tenant publik
// (getPublicSelfOrderCompany), jadi owner harus login di company itu.
export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.roleName !== "Owner") {
    return NextResponse.json(
      { error: "Hanya owner yang dapat mengunggah QRIS self order." },
      { status: 403 }
    );
  }

  const bucket = await getProductImagesBucket();
  if (!bucket) {
    return NextResponse.json(
      { error: "Bucket R2 belum tersedia. Hubungkan binding PRODUCT_IMAGES." },
      { status: 503 }
    );
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Pilih file gambar QRIS terlebih dahulu." }, { status: 400 });
    }
    if (file.size === 0 || file.size > MAX_IMAGE_BYTES) {
      return NextResponse.json({ error: "Ukuran gambar harus antara 1 byte dan 5 MB." }, { status: 400 });
    }
    const contentType = imageContentType(file);
    if (!contentType) {
      return NextResponse.json(
        { error: "Format gambar yang didukung: JPG, PNG, WebP, dan AVIF." },
        { status: 400 }
      );
    }

    await bucket.put(selfOrderQrisKey(session.companyId), await file.arrayBuffer(), {
      httpMetadata: { contentType, cacheControl: "public, max-age=60" },
    });
    return NextResponse.json({ ok: true, qrisAvailable: true });
  } catch (error) {
    console.error("[POST /api/self-order/qris-image]", error);
    return NextResponse.json({ error: "Gagal mengunggah gambar QRIS. Coba lagi." }, { status: 500 });
  }
}

// DELETE /api/self-order/qris-image — OWNER saja. Idempoten.
export async function DELETE() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.roleName !== "Owner") {
    return NextResponse.json(
      { error: "Hanya owner yang dapat menghapus QRIS self order." },
      { status: 403 }
    );
  }

  const bucket = await getProductImagesBucket();
  if (!bucket) {
    return NextResponse.json({ error: "Penyimpanan foto belum tersambung." }, { status: 503 });
  }
  try {
    await bucket.delete(selfOrderQrisKey(session.companyId));
    return NextResponse.json({ ok: true, qrisAvailable: false });
  } catch (error) {
    console.error("[DELETE /api/self-order/qris-image]", error);
    return NextResponse.json({ error: "Gagal menghapus gambar QRIS." }, { status: 500 });
  }
}
