import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission } from "@/lib/permissions";
import { voidPosTransaction } from "@/lib/pos-void";
import { PosVoidError } from "@/lib/pos-void-core";

// Batal transaksi POS: kasir hanya transaksi sendiri di shift aktif,
// Owner semua. Alasan wajib. Idempoten: void ulang mengembalikan
// alreadyVoided tanpa jurnal/stok dobel.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  try {
    const result = await voidPosTransaction({
      actor: {
        companyId: session.companyId,
        userId: session.userId,
        name: session.name,
        isOwner: session.roleName === "Owner",
        hasPosPermission: hasPagePermission(session.permissions, "pos"),
      },
      transactionId: id,
      reason: (body as { reason?: unknown }).reason,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const status = err instanceof PosVoidError ? err.status : 500;
    if (status === 500) console.error("[POST /api/pos/transactions/[id]/void]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal membatalkan transaksi." },
      { status },
    );
  }
}
