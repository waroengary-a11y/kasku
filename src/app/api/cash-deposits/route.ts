import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission } from "@/lib/permissions";
import {
  CashBankError,
  createCashDeposit,
  isOwnerSession,
  listCashDeposits,
} from "@/lib/cash-bank";

// Setoran kasir ke Kas Tunai Owner.
// GET: owner = semua setoran + ringkasan belum disetor per kasir;
// kasir = setoran sendiri + context akun asal/tujuan untuk form.
export async function GET() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!isOwnerSession(session) && !hasPagePermission(session.permissions, "pos")) {
      return NextResponse.json(
        { error: "Tidak memiliki akses setoran kasir." },
        { status: 403 }
      );
    }
    return NextResponse.json(await listCashDeposits(session));
  } catch (err) {
    console.error("[GET /api/cash-deposits]", err);
    return NextResponse.json({ error: "Gagal mengambil data setoran." }, { status: 500 });
  }
}

// POST { amount, note?, clientMutationId? }: kasir berizin pos.
// Uang belum pindah — status MENUNGGU sampai owner menerima.
export async function POST(req: Request) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (isOwnerSession(session)) {
      return NextResponse.json(
        { error: "Owner tidak perlu setor. Pakai Transfer manual di Kas & Bank." },
        { status: 400 }
      );
    }
    if (!hasPagePermission(session.permissions, "pos")) {
      return NextResponse.json(
        { error: "Tidak memiliki akses setoran kasir." },
        { status: 403 }
      );
    }
    const body = (await req.json().catch(() => ({}))) as {
      amount?: unknown;
      note?: unknown;
      clientMutationId?: unknown;
    };
    const { deposit, existed } = await createCashDeposit(session, {
      amount: Number(body.amount),
      note: typeof body.note === "string" ? body.note : null,
      clientMutationId:
        typeof body.clientMutationId === "string" ? body.clientMutationId : null,
    });
    return NextResponse.json({ deposit }, { status: existed ? 200 : 201 });
  } catch (err) {
    if (err instanceof CashBankError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[POST /api/cash-deposits]", err);
    return NextResponse.json({ error: "Gagal membuat setoran." }, { status: 500 });
  }
}
