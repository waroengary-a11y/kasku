import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import {
  CashBankError,
  confirmCashDeposit,
  isOwnerSession,
} from "@/lib/cash-bank";

// POST { action: "accept" | "reject", reason? } — owner saja.
// Accept membuat jurnal TRANSFER + CashTransfer (pembuat = kasir);
// reject menyimpan alasan. Status bukan MENUNGGU -> 409.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!isOwnerSession(session)) {
      return NextResponse.json(
        { error: "Hanya owner yang bisa menerima/menolak setoran." },
        { status: 403 }
      );
    }
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as {
      action?: unknown;
      reason?: unknown;
    };
    if (body.action !== "accept" && body.action !== "reject") {
      return NextResponse.json(
        { error: "Action wajib accept atau reject." },
        { status: 400 }
      );
    }
    const result = await confirmCashDeposit(
      session,
      id,
      body.action,
      typeof body.reason === "string" ? body.reason : null
    );
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof CashBankError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[POST /api/cash-deposits/[id]/confirm]", err);
    return NextResponse.json({ error: "Gagal memproses setoran." }, { status: 500 });
  }
}
