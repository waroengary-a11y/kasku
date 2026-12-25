import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission, type PagePermission } from "@/lib/permissions";
import { duplicateDocument, voidDocument, type DetailSlug } from "@/lib/detail-extras";
import { DocumentCreateError } from "@/lib/document-create";

const PERMISSION: Record<string, PagePermission> = {
  penjualan: "sales",
  pembelian: "purchases",
  biaya: "expenses",
};

// Aksi overflow detail: Duplikat / Void.
export async function POST(
  req: Request,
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
  const body = await req.json().catch(() => ({}));
  try {
    if (body.action === "duplicate") {
      const created = await duplicateDocument(session.companyId, session.userId, slug as DetailSlug, id);
      return NextResponse.json({ ok: true, ...created });
    }
    if (body.action === "void") {
      const result = await voidDocument(session.companyId, session.userId, slug as DetailSlug, id);
      return NextResponse.json({ ok: true, ...result });
    }
    return NextResponse.json({ error: "Aksi tidak dikenal." }, { status: 400 });
  } catch (err) {
    const status = err instanceof DocumentCreateError ? err.status : 400;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Aksi gagal." },
      { status },
    );
  }
}
