import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getPaymentExtrasMap } from "@/lib/payment-extras";
import { getProductImagesBucket } from "@/lib/product-images";

// Unduh attachment bukti pembayaran dari R2. Hanya sesi perusahaan
// pemilik pembayaran; key R2 tidak pernah diekspos ke klien.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  const payment = await prisma.payment.findFirst({
    where: { id, companyId: session.companyId },
    select: { id: true },
  });
  if (!payment) {
    return NextResponse.json({ error: "Pembayaran tidak ditemukan." }, { status: 404 });
  }
  const extras = (await getPaymentExtrasMap([id])).get(id);
  if (!extras?.attachmentKey) {
    return NextResponse.json({ error: "Attachment tidak ditemukan." }, { status: 404 });
  }
  const bucket = await getProductImagesBucket();
  if (!bucket) {
    return NextResponse.json(
      { error: "Penyimpanan attachment belum tersambung." },
      { status: 503 }
    );
  }
  const object = await bucket.get(extras.attachmentKey);
  if (!object) {
    return NextResponse.json({ error: "Attachment tidak ditemukan." }, { status: 404 });
  }
  const filename = (extras.attachmentName || "attachment").replace(/"/g, "");
  return new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
