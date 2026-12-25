import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { createFlowDoc, listFlowDocs } from "@/lib/document-flow";

// API lama pesanan pembelian: kini membaca/menulis dokumen alur
// yang sama dengan UI Pesanan Pembelian (item tersimpan di
// document_flow_items, dulu item tidak disimpan sama sekali).

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const docs = await listFlowDocs(session.companyId, "pesanan-pembelian");
    return NextResponse.json({
      orders: docs.map((d) => ({
        id: d.id,
        poNo: d.docNo,
        contactId: d.contactId,
        transDate: d.transDate,
        status: d.displayStatus,
        grandTotal: d.grandTotal,
        contact: { id: d.contactId, name: d.contactName },
      })),
    });
  } catch (err) {
    console.error("[GET /api/purchases/orders]", err);
    return NextResponse.json({ error: "Gagal mengambil data purchase order." }, { status: 500 });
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
      "pesanan-pembelian",
      {
        contactId: body.contactId,
        transDate: body.transDate,
        items: (body.items ?? []).map((i: Record<string, unknown>) => ({
          productId: (i.productId as string) || null,
          description: String(i.description ?? ""),
          qty: Number(i.qty) || 0,
          unitPrice: Number(i.unitCost) || 0,
          taxRate: Number(i.taxRate) || 0,
        })),
      },
    );
    return NextResponse.json({ order: doc }, { status: 201 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal membuat Purchase Order." },
      { status: 400 },
    );
  }
}
