import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission } from "@/lib/permissions";
import { editPosPayment, getPosPaymentEditData } from "@/lib/pos-payment-edit";
import { PosVoidError } from "@/lib/pos-void-core";

// Edit pembayaran transaksi POS: kasir hanya transaksi sendiri di shift
// aktif, Owner semua, alasan wajib, total kaki = total transaksi.
// Channel online ditolak (piutang platform). GET = data form edit.
function actorFrom(session: NonNullable<Awaited<ReturnType<typeof getSession>>>) {
  return {
    companyId: session.companyId,
    userId: session.userId,
    name: session.name,
    isOwner: session.roleName === "Owner",
    hasPosPermission: hasPagePermission(session.permissions, "pos"),
  };
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });
  const { id } = await params;
  try {
    const data = await getPosPaymentEditData({ actor: actorFrom(session), transactionId: id });
    return NextResponse.json({ ok: true, ...data });
  } catch (err) {
    const status = err instanceof PosVoidError ? err.status : 500;
    if (status === 500) console.error("[GET /api/pos/transactions/[id]/payment]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal memuat data pembayaran." },
      { status },
    );
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { reason?: unknown; payments?: unknown };
  try {
    const result = await editPosPayment({
      actor: actorFrom(session),
      transactionId: id,
      reason: body.reason,
      payments: body.payments,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const status = err instanceof PosVoidError ? err.status : 500;
    if (status === 500) console.error("[POST /api/pos/transactions/[id]/payment]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal mengedit pembayaran." },
      { status },
    );
  }
}
