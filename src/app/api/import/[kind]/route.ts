import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission, type PagePermission } from "@/lib/permissions";
import { isImportKind } from "@/lib/import-csv-core";
import { runImportCsv } from "@/lib/import-csv";

// Import CSV tagihan penjualan/pembelian/biaya. dryRun=true hanya
// pratinjau + validasi per baris (nol tulisan); dryRun=false
// menyimpan sesudah validasi lolos semua.

const PERMISSION: Record<string, PagePermission> = {
  "tagihan-penjualan": "sales",
  "tagihan-pembelian": "purchases",
  biaya: "expenses",
};

export async function POST(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!isImportKind(kind)) {
    return NextResponse.json({ error: "Jenis import tidak dikenal." }, { status: 404 });
  }
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.roleName !== "Owner" && !hasPagePermission(session.permissions, PERMISSION[kind])) {
    return NextResponse.json({ error: "Tidak memiliki akses halaman ini." }, { status: 403 });
  }
  try {
    const body = (await req.json()) as { csv?: string; dryRun?: boolean };
    if (!body.csv || typeof body.csv !== "string") {
      return NextResponse.json({ error: "Isi berkas CSV wajib dikirim." }, { status: 400 });
    }
    if (body.csv.length > 1_000_000) {
      return NextResponse.json({ error: "Berkas CSV terlalu besar (maksimal 1 MB)." }, { status: 400 });
    }
    const result = await runImportCsv(
      session.companyId,
      session.userId,
      kind,
      body.csv,
      body.dryRun !== false,
    );
    return NextResponse.json(result, { status: result.ok || result.dryRun ? 200 : 422 });
  } catch (err) {
    console.error("[POST /api/import]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal import CSV." },
      { status: 500 },
    );
  }
}
