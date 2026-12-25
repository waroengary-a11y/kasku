import { NextResponse } from "next/server";
import { flowSession } from "@/lib/flow-session";
import { FlowError, getFlowDoc, updateFlowDoc, type FlowDocInput } from "@/lib/document-flow";

// Detail + edit dokumen alur.

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ kind: string; id: string }> },
) {
  const { kind: kindParam, id } = await params;
  const auth = await flowSession(kindParam);
  if (!("session" in auth)) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const doc = await getFlowDoc(auth.session.companyId, auth.kind, id);
    if (!doc) return NextResponse.json({ error: "Dokumen tidak ditemukan." }, { status: 404 });
    return NextResponse.json({ doc });
  } catch (err) {
    console.error("[GET /api/documents/[kind]/[id]]", err);
    return NextResponse.json({ error: "Gagal mengambil dokumen." }, { status: 500 });
  }
}

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ kind: string; id: string }> },
) {
  const { kind: kindParam, id } = await params;
  const auth = await flowSession(kindParam);
  if (!("session" in auth)) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const body = (await req.json()) as FlowDocInput;
    const doc = await updateFlowDoc(
      auth.session.companyId,
      { userId: auth.session.userId, name: auth.session.name },
      auth.kind,
      id,
      body,
    );
    return NextResponse.json({ doc });
  } catch (err) {
    const status = err instanceof FlowError ? err.status : 400;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menyimpan dokumen." },
      { status },
    );
  }
}
