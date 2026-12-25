import { NextResponse } from "next/server";
import { flowSession } from "@/lib/flow-session";
import { FlowError, createFlowDoc, listFlowDocs, type FlowDocInput } from "@/lib/document-flow";

// Daftar + buat dokumen alur (Penawaran/Pemesanan/Pengiriman/
// Pesanan Pembelian/Pengiriman Pembelian).

export async function GET(_req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind: kindParam } = await params;
  const auth = await flowSession(kindParam);
  if (!("session" in auth)) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const docs = await listFlowDocs(auth.session.companyId, auth.kind);
    return NextResponse.json({ docs });
  } catch (err) {
    console.error("[GET /api/documents]", err);
    return NextResponse.json({ error: "Gagal mengambil data dokumen." }, { status: 500 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind: kindParam } = await params;
  const auth = await flowSession(kindParam);
  if (!("session" in auth)) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const body = (await req.json()) as FlowDocInput;
    const doc = await createFlowDoc(
      auth.session.companyId,
      { userId: auth.session.userId, name: auth.session.name },
      auth.kind,
      body,
    );
    return NextResponse.json({ doc }, { status: 201 });
  } catch (err) {
    const status = err instanceof FlowError ? err.status : 400;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menyimpan dokumen." },
      { status },
    );
  }
}
