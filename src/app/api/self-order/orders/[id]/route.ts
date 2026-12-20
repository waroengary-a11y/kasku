import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission } from "@/lib/permissions";
import {
  SELF_ORDER_STATUS,
  SelfOrderError,
  updateSelfOrderStatus,
  waStageForStatus,
  type SelfOrderStatus,
} from "@/lib/self-order";
import { sendSelfOrderStageWhatsApp } from "@/lib/fonnte";
import { publicRequestOrigin } from "@/lib/request-origin";
import { notifyStopRinging } from "@/lib/push-notifications";

// PATCH /api/self-order/orders/[id] — kasir/owner (sesi + izin pos).
// Body kontrak: { status, invoiceId?, rejectReason? }
//   status: DITERIMA | DITOLAK | SIAP | SELESAI
//   transisi sah: MENUNGGU_KONFIRMASI->DITERIMA/DITOLAK,
//                 DITERIMA->SIAP, SIAP->SELESAI (selain itu 409)
//   invoiceId: titik checkout — QRIS di muka saat DITERIMA,
//              bayar di kasir saat SELESAI; tahap akhir QRIS
//              (Diserahkan) tanpa invoiceId baru.
//   rejectReason: alasan opsional saat DITOLAK.
// WA tahap terkait dikirim server-side; kegagalan kirim tidak
// menggagalkan transisi (status kirim tercatat di order.wa).
// Legacy { action: "SELESAI"|"BATALKAN" } tetap diterima terpetakan.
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

    let status: SelfOrderStatus | null = null;
    if (typeof body.status === "string") {
      const allowed: string[] = [
        SELF_ORDER_STATUS.DITERIMA,
        SELF_ORDER_STATUS.DITOLAK,
        SELF_ORDER_STATUS.SIAP,
        SELF_ORDER_STATUS.SELESAI,
      ];
      if (!allowed.includes(body.status)) {
        return NextResponse.json(
          { error: 'Status harus "DITERIMA", "DITOLAK", "SIAP", atau "SELESAI".' },
          { status: 400 }
        );
      }
      status = body.status as SelfOrderStatus;
    } else if (body.action === "SELESAI") {
      status = SELF_ORDER_STATUS.SELESAI;
    } else if (body.action === "BATALKAN") {
      status = SELF_ORDER_STATUS.DITOLAK;
    }
    if (!status) {
      return NextResponse.json(
        { error: 'Status harus "DITERIMA", "DITOLAK", "SIAP", atau "SELESAI".' },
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

    let rejectReason: string | null = null;
    if (body.rejectReason !== undefined && body.rejectReason !== null) {
      if (typeof body.rejectReason !== "string" || body.rejectReason.trim().length > 300) {
        return NextResponse.json(
          { error: "Alasan penolakan maksimal 300 karakter." },
          { status: 400 }
        );
      }
      rejectReason = body.rejectReason.trim() || null;
    }

    const { id } = await params;
    const order = await updateSelfOrderStatus({
      companyId: session.companyId,
      id,
      status,
      invoiceId,
      rejectReason,
    });

    // Bunyi berulang di HP kasir berhenti begitu pesanan
    // diterima/ditolak, dari perangkat mana pun.
    if (
      order.status === SELF_ORDER_STATUS.DITERIMA ||
      order.status === SELF_ORDER_STATUS.DITOLAK
    ) {
      await notifyStopRinging({ companyId: session.companyId, orderId: order.id });
    }

    // WhatsApp tahap terkait (diterima/ditolak/siap/lunasDiserahkan)
    // otomatis via Fonnte, idempoten per tahap. Kegagalan kirim
    // TIDAK menggagalkan transisi; tercatat di order.wa[stage] dan
    // bisa dikirim ulang manual dari panel.
    const stage = waStageForStatus(order.status);
    if (stage) {
      try {
        const { wa } = await sendSelfOrderStageWhatsApp({
          companyId: session.companyId,
          order,
          stage,
          origin: publicRequestOrigin(request),
        });
        return NextResponse.json({ order: { ...order, wa, waLog: wa } });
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
