import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createExpenseDoc, DocumentCreateError } from "@/lib/document-create";

export async function GET(req: Request) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // ?mine=true: kasir hanya melihat biaya yang dibuatnya sendiri
    // (owner tetap melihat semua). Dipakai menu Biaya di APK.
    const mine = new URL(req.url).searchParams.get("mine") === "true";
    let where: { companyId: string; createdById?: string } = { companyId: session.companyId };
    if (mine) {
      // Role sudah dibaca sekali di getSession (P1-5): tanpa query ulang.
      if (session.roleName !== "Owner") {
        where = { ...where, createdById: session.userId };
      }
    }

    // Daftar hanya butuh JUMLAH item (itemCount), bukan rincian item —
    // rincian item hanya dipakai di detail (GET /api/expenses/[id]).
    // Dulu include items menarik SEMUA baris item semua biaya tanpa
    // batas: query terberat saat cold start worker → 500 di buka
    // pertama, hilang saat reload. Kini _count + take 100.
    const expenses = await prisma.expense.findMany({
      where,
      include: {
        contact: { select: { id: true, name: true } },
        _count: { select: { items: true } },
      },
      orderBy: { transDate: "desc" },
      take: 100,
    });

    const result = expenses.map((e) => ({
      id: e.id,
      expenseNo: e.expenseNo,
      transDate: e.transDate,
      dueDate: e.dueDate,
      status: e.status,
      grandTotal: Number(e.grandTotal),
      paidAmount: Number(e.paidAmount),
      balanceDue: Number(e.grandTotal) - Number(e.paidAmount),
      contact: e.contact,
      itemCount: e._count.items,
      createdAt: e.createdAt,
    }));

    return NextResponse.json({ expenses: result });
  } catch (err) {
    console.error("[GET /api/expenses]", err);
    return NextResponse.json({ error: "Gagal mengambil data biaya." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const expense = await createExpenseDoc(session.companyId, session.userId, body);
    return NextResponse.json({ expense }, { status: 201 });
  } catch (err) {
    console.error("[POST /api/expenses]", err);
    const status = err instanceof DocumentCreateError ? err.status : 500;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal membuat biaya." },
      { status },
    );
  }
}
