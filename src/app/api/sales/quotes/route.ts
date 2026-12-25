import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { createFlowDoc, listFlowDocs } from "@/lib/document-flow";

// API lama penawaran: kini membaca/menulis dokumen alur yang sama
// dengan UI Penawaran (item tersimpan di document_flow_items,
// dulu item tidak disimpan sama sekali).

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const docs = await listFlowDocs(session.companyId, "penawaran");
    return NextResponse.json({
      quotes: docs.map((d) => ({
        id: d.id,
        docNo: d.docNo,
        contactId: d.contactId,
        transDate: d.transDate,
        expiryDate: d.expiryDate,
        status: d.displayStatus,
        subtotal: d.subtotal,
        taxTotal: d.taxTotal,
        grandTotal: d.grandTotal,
        notes: d.notes,
        contact: { id: d.contactId, name: d.contactName },
      })),
    });
  } catch (err) {
    console.error("[GET /api/sales/quotes]", err);
    return NextResponse.json({ error: "Gagal mengambil data penawaran." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = await req.json();
    const doc = await createFlowDoc(
      session.companyId,
      { userId: session.userId, name: session.name },
      "penawaran",
      {
        contactId: body.contactId,
        transDate: body.transDate,
        expiryDate: body.expiryDate || null,
        notes: body.notes || null,
        items: (body.items ?? []).map((i: Record<string, unknown>) => ({
          productId: (i.productId as string) || null,
          description: String(i.description ?? ""),
          qty: Number(i.qty) || 0,
          unitPrice: Number(i.unitPrice) || 0,
          taxRate: Number(i.taxRate) || 0,
        })),
      },
    );
    return NextResponse.json({ quote: doc, items: doc.items }, { status: 201 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal membuat penawaran." },
      { status: 400 },
    );
  }
}
