import { NextResponse } from "next/server";
import { flowSession } from "@/lib/flow-session";
import { FlowError, getFlowAttachment, storeFlowAttachment } from "@/lib/document-flow";
import { getProductImagesBucket } from "@/lib/product-images";

// Attachment dokumen alur: unggah (maks 5 MB, JPG/PNG/WebP/PDF)
// dan unduh terautentikasi perusahaan pemilik. Key R2 tidak
// pernah diekspos ke klien.

export async function POST(
  req: Request,
  { params }: { params: Promise<{ kind: string; id: string }> },
) {
  const { kind: kindParam, id } = await params;
  const auth = await flowSession(kindParam);
  if (!("session" in auth)) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const form = await req.formData();
    const file = form.get("attachment");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "Berkas lampiran wajib dipilih." }, { status: 400 });
    }
    const stored = await storeFlowAttachment(auth.session.companyId, auth.kind, id, file);
    return NextResponse.json({ attachmentName: stored.name });
  } catch (err) {
    const status = err instanceof FlowError ? err.status : 400;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal mengunggah lampiran." },
      { status },
    );
  }
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ kind: string; id: string }> },
) {
  const { kind: kindParam, id } = await params;
  const auth = await flowSession(kindParam);
  if (!("session" in auth)) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const attachment = await getFlowAttachment(auth.session.companyId, auth.kind, id);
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
  const filename = attachment.name.replace(/"/g, "");
  return new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
