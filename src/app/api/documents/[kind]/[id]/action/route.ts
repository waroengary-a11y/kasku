import { NextResponse } from "next/server";
import { flowSession } from "@/lib/flow-session";
import { FlowError, runFlowAction } from "@/lib/document-flow";
import type { FlowAction } from "@/lib/document-flow-core";

// Aksi dokumen alur: tandai status, duplikat, konversi Pemesanan,
// Buat Pengiriman, Buat Tagihan (qty sebagian per item lewat
// quantities: { [itemId]: qty }).

export async function POST(
  req: Request,
  { params }: { params: Promise<{ kind: string; id: string }> },
) {
  const { kind: kindParam, id } = await params;
  const auth = await flowSession(kindParam);
  if (!("session" in auth)) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const body = (await req.json()) as {
      action: FlowAction;
      quantities?: Record<string, number>;
    };
    if (!body.action) return NextResponse.json({ error: "Aksi wajib diisi." }, { status: 400 });
    const result = await runFlowAction(
      auth.session.companyId,
      { userId: auth.session.userId, name: auth.session.name },
      auth.kind,
      id,
      body.action,
      body.quantities,
    );
    return NextResponse.json(result);
  } catch (err) {
    const status = err instanceof FlowError ? err.status : 400;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menjalankan aksi dokumen." },
      { status },
    );
  }
}
