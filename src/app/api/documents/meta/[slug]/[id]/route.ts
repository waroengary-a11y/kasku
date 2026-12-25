import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission, type PagePermission } from "@/lib/permissions";
import { META_SLUG, getDocumentMeta, storeDocumentMeta } from "@/lib/document-meta";
import { prisma } from "@/lib/prisma";

// Meta dokumen Tagihan Penjualan/Pembelian/Biaya: Email, Gudang,
// Salesperson, Tag Peritem. Dokumen wajib milik
// perusahaan sesi.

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

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string; id: string }> },
) {
  const { slug, id } = await params;
  const auth = await authorize(slug, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const meta = await getDocumentMeta(auth.session.companyId, auth.docType, id);
  return NextResponse.json({ meta });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string; id: string }> },
) {
  const { slug, id } = await params;
  const auth = await authorize(slug, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const body = await req.json();
    await storeDocumentMeta(auth.session.companyId, auth.docType, id, {
      email: body.email ?? null,
      warehouseId: body.warehouseId ?? null,
      warehouseName: body.warehouseName ?? null,
      salespersonId: body.salespersonId ?? null,
      salespersonName: body.salespersonName ?? null,
      shippingAddress: body.shippingAddress ?? null,
      shippingCourier: body.shippingCourier ?? null,
      itemTags: Array.isArray(body.itemTags) ? body.itemTags.map((t: unknown) => String(t ?? "")) : [],
    });
    const meta = await getDocumentMeta(auth.session.companyId, auth.docType, id);
    return NextResponse.json({ meta });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menyimpan meta dokumen." },
      { status: 400 },
    );
  }
}
