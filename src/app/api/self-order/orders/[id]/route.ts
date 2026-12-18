import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission } from "@/lib/permissions";
import { SelfOrderError, updateSelfOrderStatus } from "@/lib/self-order";
import { sendSelfOrderWhatsApp } from "@/lib/fonnte";

// PATCH /api/self-order/orders/[id] — kasir/owner (sesi + izin pos).
// Body: { action: "SELESAI", invoiceId? } | { action: "BATALKAN" }
// Hanya dari status menunggu dan hanya pesanan company sesi.
// 404 = tidak ada di company sesi, 409 = sudah selesai/dibatalkan.
export async function PATCH(
  request: Request,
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

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("bad body");
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "Data tidak valid." }, { status: 400 });
    }

    const action = body.action;
    if (action !== "SELESAI" && action !== "BATALKAN") {
      return NextResponse.json(
        { error: 'Action harus "SELESAI" atau "BATALKAN".' },
        { status: 400 }
      );
    }

    let invoiceId: string | null = null;
    if (body.invoiceId !== undefined && body.invoiceId !== null && body.invoiceId !== "") {
      if (typeof body.invoiceId !== "string" || body.invoiceId.trim().length > 100) {
        return NextResponse.json({ error: "invoiceId tidak valid." }, { status: 400 });
      }
      invoiceId = body.invoiceId.trim();
    }

    const { id } = await params;
    const order = await updateSelfOrderStatus({
      companyId: session.companyId,
      id,
      action,
      invoiceId,
    });
    // Pesanan diterima kasir -> WhatsApp otomatis via Fonnte.
    // Kegagalan kirim TIDAK menggagalkan pesanan; statusnya dicatat
    // di waStatus/waError dan bisa dikirim ulang manual dari panel.
    // Pesanan dibatalkan tidak dikirimi apa pun.
    if (action === "SELESAI") {
      try {
        const wa = await sendSelfOrderWhatsApp({
          companyId: session.companyId,
          order,
        });
        return NextResponse.json({
          order: { ...order, waStatus: wa.waStatus, waError: wa.waError },
        });
      } catch (waErr) {
        console.error("[self-order WA]", waErr);
      }
    }
    return NextResponse.json({ order });
  } catch (err) {
    if (err instanceof SelfOrderError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[PATCH /api/self-order/orders/[id]]", err);
    return NextResponse.json({ error: "Gagal memperbarui pesanan." }, { status: 500 });
  }
}
