import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission } from "@/lib/permissions";
import {
  SELF_ORDER_WA_STAGES,
  getSelfOrderById,
  type SelfOrderWaStage,
} from "@/lib/self-order";
import { isWaStageEligible, sendSelfOrderStageWhatsApp } from "@/lib/fonnte";

// POST /api/self-order/orders/[id]/wa-resend — kasir/owner (izin pos).
// Body: { stage?: "diterima"|"ditolak"|"siap"|"lunasDiserahkan" }
// Kirim ulang manual WhatsApp satu tahap yang GAGAL (atau belum
// pernah terkirim). Tanpa stage: tahap terakhir sesuai status
// pesanan. Sudah TERKIRIM = tidak dikirim lagi.
export async function POST(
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

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    let stage: SelfOrderWaStage | null = null;
    if (body && body.stage !== undefined && body.stage !== null) {
      if (
        typeof body.stage !== "string" ||
        !(SELF_ORDER_WA_STAGES as readonly string[]).includes(body.stage)
      ) {
        return NextResponse.json(
          { error: 'Stage harus "diterima", "ditolak", "siap", atau "lunasDiserahkan".' },
          { status: 400 }
        );
      }
      stage = body.stage as SelfOrderWaStage;
    }

    const { id } = await params;
    const order = await getSelfOrderById(session.companyId, id);
    if (!order) {
      return NextResponse.json({ error: "Pesanan tidak ditemukan." }, { status: 404 });
    }

    if (!stage) {
      stage =
        order.status === "SELESAI"
          ? "lunasDiserahkan"
          : order.status === "DITOLAK"
            ? "ditolak"
            : order.status === "SIAP"
              ? "siap"
              : order.status === "DITERIMA"
                ? "diterima"
                : null;
      if (!stage) {
        return NextResponse.json(
          { error: "WhatsApp dikirim setelah kasir menerima/menolak pesanan." },
          { status: 409 }
        );
      }
    }
    if (!isWaStageEligible(order, stage)) {
      return NextResponse.json(
        { error: `WhatsApp tahap ${stage} belum bisa dikirim untuk pesanan berstatus ${order.status}.` },
        { status: 409 }
      );
    }
    if (order.wa[stage]?.status === "TERKIRIM") {
      return NextResponse.json({
        stage,
        wa: order.wa,
        waLog: order.wa,
        waStatus: "TERKIRIM",
        waError: null,
        alreadySent: true,
      });
    }
    const { wa, entry } = await sendSelfOrderStageWhatsApp({
      companyId: session.companyId,
      order,
      stage,
      force: true,
    });
    return NextResponse.json({
      stage,
      wa,
      waLog: wa,
      entry,
      waStatus: entry?.status ?? null,
      waError: entry?.error ?? null,
    });
  } catch (err) {
    console.error("[POST /api/self-order/orders/[id]/wa-resend]", err);
    return NextResponse.json({ error: "Gagal mengirim ulang WhatsApp." }, { status: 500 });
  }
}
