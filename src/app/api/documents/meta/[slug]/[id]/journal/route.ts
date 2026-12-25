import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission, type PagePermission } from "@/lib/permissions";
import { getDetailJournalAudit, type DetailSlug } from "@/lib/detail-extras";

const PERMISSION: Record<string, PagePermission> = {
  penjualan: "sales",
  pembelian: "purchases",
  biaya: "expenses",
};

// Jurnal + audit dokumen detail (overflow Jurnal/Audit + log Pantau).
// GET nol tulisan.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string; id: string }> },
) {
  const { slug, id } = await params;
  if (!PERMISSION[slug]) {
    return NextResponse.json({ error: "Jenis dokumen tidak dikenal." }, { status: 404 });
  }
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.roleName !== "Owner" && !hasPagePermission(session.permissions, PERMISSION[slug])) {
    return NextResponse.json({ error: "Tidak memiliki akses halaman ini." }, { status: 403 });
  }
  const data = await getDetailJournalAudit(session.companyId, slug as DetailSlug, id);
  if (!data) return NextResponse.json({ error: "Dokumen tidak ditemukan." }, { status: 404 });
  return NextResponse.json(data);
}
