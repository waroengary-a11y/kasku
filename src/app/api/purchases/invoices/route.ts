import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createPurchaseBillDoc, DocumentCreateError } from "@/lib/document-create";

export async function GET(req: Request) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // ?mine=true (dipakai APK): kasir hanya melihat faktur yang ia buat
    // sendiri. Owner tetap melihat semua.
    const { searchParams } = new URL(req.url);
    const mineOnly = searchParams.get("mine") === "true";
    const where: { companyId: string; createdById?: string } = { companyId: session.companyId };

    if (mineOnly) {
      // Role sudah dibaca sekali di getSession (P1-5): tanpa query ulang.
      const isOwner = session.roleName === "Owner";
      if (!isOwner) where.createdById = session.userId;
    }

    // Daftar hanya butuh ringkasan faktur + JUMLAH item (teks N item di
    // kartu daftar) — rincian item dipakai detail lewat GET /[id].
    // Dulu include items+product TANPA LIMIT, kini _count + 100
    // faktur terbaru. (Sebelumnya _count tidak pernah dikirim server
    // sehingga teks jumlah item tidak pernah tampil.)
    const invoices = await prisma.purchaseInvoice.findMany({
      where,
      include: {
        contact: { select: { id: true, name: true } },
        _count: { select: { items: true } },
      },
      orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
      take: 100,
    });

    return NextResponse.json({ invoices });
  } catch (err) {
    console.error("[GET /api/purchases/invoices]", err);
    return NextResponse.json({ error: "Gagal mengambil data pembelian." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const invoice = await createPurchaseBillDoc(session.companyId, session.userId, body);
    return NextResponse.json({ invoice: invoice }, { status: 201 });
  } catch (err: unknown) {
    const status = err instanceof DocumentCreateError ? err.status : 400;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal membuat dokumen." },
      { status }
    );
  }
}
