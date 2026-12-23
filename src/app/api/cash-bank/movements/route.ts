import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { canAccessCashBank, CashBankError, getCashBankMovements } from "@/lib/cash-bank";

// Log mutasi Kas & Bank lengkap (semua jurnal POSTED akun kas/bank),
// 50/halaman keyset cursor. Izin: owner atau permission cashBank —
// kasir tanpa cashBank tidak bisa melihat log semua akun.
export async function GET(req: Request) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canAccessCashBank(session)) {
      return NextResponse.json(
        { error: "Tidak memiliki akses Kas & Bank." },
        { status: 403 }
      );
    }
    const url = new URL(req.url);
    const limitParam = Number(url.searchParams.get("limit"));
    const result = await getCashBankMovements(session.companyId, {
      accountId: url.searchParams.get("accountId"),
      cursor: url.searchParams.get("cursor"),
      limit: Number.isFinite(limitParam) && limitParam > 0 ? limitParam : 50,
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof CashBankError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[GET /api/cash-bank/movements]", err);
    return NextResponse.json(
      { error: "Gagal mengambil riwayat Kas & Bank." },
      { status: 500 }
    );
  }
}
