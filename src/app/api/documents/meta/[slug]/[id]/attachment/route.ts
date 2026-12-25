import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission, type PagePermission } from "@/lib/permissions";
import { META_SLUG, getMetaAttachment, storeMetaAttachment } from "@/lib/document-meta";
import { getProductImagesBucket } from "@/lib/product-images";
import { prisma } from "@/lib/prisma";

// Attachment dokumen Tagihan/Biaya: unggah maks 5 MB
// (JPG/PNG/WebP/PDF) + unduh terautentikasi perusahaan pemilik.

const PERMISSION: Record<string, PagePermission> = {
  penjualan: "sales",
  pembelian: "purchases",
  biaya: "expenses",
};

async function authorize(slug: string, id: string) {
  const docType = META_SLUG[slug];
  if (!docType) return { ok: false as const, error: "Jenis dokumen tidak dikenal.", status: 404 as const };
  const session = await getSession();
  if (!session) return { ok: false as const, error: "Unauthorized", status: 401 as const };
  if (session.roleName !== "Owner" && !hasPagePermission(session.permissions, PERMISSION[slug])) {
    return { ok: false as const, error: "Tidak memiliki akses halaman ini.", status: 403 as const };
  }
  const exists =
    docType === "SALES_INVOICE"
      ? await prisma.salesInvoice.findFirst({ where: { id, companyId: session.companyId }, select: { id: true } })
      : docType === "PURCHASE_INVOICE"
        ? await prisma.purchaseInvoice.findFirst({ where: { id, companyId: session.companyId }, select: { id: true } })
        : await prisma.expense.findFirst({ where: { id, companyId: session.companyId }, select: { id: true } });
  if (!exists) return { ok: false as const, error: "Dokumen tidak ditemukan.", status: 404 as const };
  return { ok: true as const, docType, session };
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string; id: string }> },
) {
  const { slug, id } = await params;
  const auth = await authorize(slug, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const form = await req.formData();
    const file = form.get("attachment");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "Berkas lampiran wajib dipilih." }, { status: 400 });
    }
    const stored = await storeMetaAttachment(auth.session.companyId, auth.docType, id, file);
    return NextResponse.json({ attachmentName: stored.name });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal mengunggah lampiran." },
      { status: 400 },
    );
  }
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string; id: string }> },
) {
  const { slug, id } = await params;
  const auth = await authorize(slug, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const attachment = await getMetaAttachment(auth.session.companyId, auth.docType, id);
  if (!attachment) {
    return NextResponse.json({ error: "Attachment tidak ditemukan." }, { status: 404 });
  }
  const bucket = await getProductImagesBucket();
  if (!bucket) {
    return NextResponse.json({ error: "Penyimpanan attachment belum tersambung." }, { status: 503 });
  }
  const object = await bucket.get(attachment.key);
  if (!object) {
    return NextResponse.json({ error: "Attachment tidak ditemukan." }, { status: 404 });
  }
  return new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${attachment.name.replace(/"/g, "")}"`,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
