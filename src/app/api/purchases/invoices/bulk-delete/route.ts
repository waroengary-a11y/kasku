import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { deleteInvoicesSafely } from "@/lib/invoice-delete";

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = await req.json();
    if (!Array.isArray(body?.ids) || body.ids.some((id: unknown) => typeof id !== "string")) {
      return NextResponse.json({ error: "Daftar tagihan tidak valid." }, { status: 400 });
    }
    const result = await deleteInvoicesSafely({ kind: "purchase", ids: body.ids, companyId: session.companyId });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gagal menghapus tagihan pembelian terpilih.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
