import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission } from "@/lib/permissions";
import { ensureSelfOrderTable, parseSelfOrderRow } from "@/lib/self-order";
import { prisma } from "@/lib/prisma";
import { sendSelfOrderWhatsApp } from "@/lib/fonnte";

// POST /api/self-order/orders/[id]/wa-resend — kasir/owner (izin pos).
// Kirim ulang manual WhatsApp untuk pesanan SELESAI yang WA-nya
// belum terkirim/gagal. Sudah TERKIRIM = tidak dikirim lagi.
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!session.isActive) {
      return NextResponse.json({ error: "Akun karyawan tidak aktif." }, { status: 403 });
    }
    const isOwner = session.roleName === "Owner";
    if (!isOwner && !hasPagePermission(session.permissions, "pos")) {
      return NextResponse.json(
        { error: "Akun ini tidak memiliki akses Kasir POS." },
        { status: 403 }
      );
    }

    const { id } = await params;
    await ensureSelfOrderTable();
    const rows = await prisma.$queryRawUnsafe<Parameters<typeof parseSelfOrderRow>[0][]>(
      `SELECT "id", "companyId", "queueNo", "orderDate", "customerName", "customerPhone",
              "itemsJson", "total", "paymentMethod", "status", "invoiceId",
              "waStatus", "waError", "createdAt", "updatedAt"
       FROM "self_orders" WHERE "id" = ? AND "companyId" = ?`,
      id,
      session.companyId
    );
    if (!rows[0]) {
      return NextResponse.json({ error: "Pesanan tidak ditemukan." }, { status: 404 });
    }
    const order = parseSelfOrderRow(rows[0]);
    if (order.status !== "SELESAI") {
      return NextResponse.json(
        { error: "WhatsApp hanya dikirim untuk pesanan yang sudah diterima kasir." },
        { status: 409 }
      );
    }
    if (order.waStatus === "TERKIRIM") {
      return NextResponse.json({ waStatus: "TERKIRIM", waError: null, alreadySent: true });
    }
    const result = await sendSelfOrderWhatsApp({
      companyId: session.companyId,
      order,
      force: true,
    });
    return NextResponse.json(result);
  } catch (err) {
    console.error("[POST /api/self-order/orders/[id]/wa-resend]", err);
    return NextResponse.json({ error: "Gagal mengirim ulang WhatsApp." }, { status: 500 });
  }
}
