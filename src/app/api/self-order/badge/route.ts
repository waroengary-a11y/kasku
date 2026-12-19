import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission } from "@/lib/permissions";
import { countSelfOrderBadge } from "@/lib/self-order";

// GET /api/self-order/badge — kasir/owner (sesi + izin pos, sama
// seperti GET /api/self-order/orders). Hanya { count }:
// MENUNGGU_KONFIRMASI (+status mentah lama) + SIAP, dihitung COUNT
// terindeks di D1 — badge nav tidak lagi menarik daftar penuh.
export async function GET() {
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

    const count = await countSelfOrderBadge(session.companyId);
    return NextResponse.json({ count }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[GET /api/self-order/badge]", err);
    return NextResponse.json({ error: "Gagal memuat badge pesanan masuk." }, { status: 500 });
  }
}
