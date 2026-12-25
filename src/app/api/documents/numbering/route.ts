import { NextResponse } from "next/server";
import { flowSession } from "@/lib/flow-session";
import { FlowError, updateFlowNumbering } from "@/lib/document-flow";

// Gear penomoran dokumen alur: prefix + jumlah digit untuk nomor
// berikutnya. Dokumen lama tidak berubah nomornya.

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { kind: string; prefix: string; padding: number };
    const auth = await flowSession(body.kind || "");
    if (!("session" in auth)) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const nextNo = await updateFlowNumbering(
      auth.session.companyId,
      auth.kind,
      body.prefix || "",
      Number(body.padding) || 4,
    );
    return NextResponse.json({ nextNo });
  } catch (err) {
    const status = err instanceof FlowError ? err.status : 400;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menyimpan penomoran." },
      { status },
    );
  }
}
