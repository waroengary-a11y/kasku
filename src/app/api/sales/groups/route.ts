import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission } from "@/lib/permissions";
import {
  getSalesGroupDetail,
  getSalesGroups,
  normalizeSalesGroupDate,
  SALES_GROUP_CHANNELS,
  type SalesGroupChannelId,
} from "@/lib/sales-groups";

// Kumpulan Penjualan per channel per tanggal: GET ?date=YYYY-MM-DD
// mengembalikan grup Offline/GoFood/GrabFood/ShopeeFood + Tagihan
// Manual (total server aggregate). GET ?date=&channel=offline|gofood|
// grabfood|shopeefood|manual&cursor= mengembalikan rincian transaksi
// grup itu, 50/halaman keyset. Izin: Owner atau permission sales.
export async function GET(req: Request) {
  try {
    const session = await getSession();
    if (!session || !session.isActive) {
      return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });
    }
    const isOwner = session.roleName === "Owner";
    if (!isOwner && !hasPagePermission(session.permissions, "sales")) {
      return NextResponse.json(
        { error: "Tidak memiliki akses Penjualan." },
        { status: 403 },
      );
    }
    const url = new URL(req.url);
    const date = normalizeSalesGroupDate(url.searchParams.get("date"));
    const channel = url.searchParams.get("channel");
    if (channel) {
      const valid =
        channel === "manual" ||
        SALES_GROUP_CHANNELS.some((c) => c.id === channel);
      if (!valid) {
        return NextResponse.json({ error: "Channel tidak dikenal." }, { status: 400 });
      }
      const detail = await getSalesGroupDetail(
        session.companyId,
        date,
        channel as SalesGroupChannelId,
        url.searchParams.get("cursor"),
      );
      return NextResponse.json({ date, channel, ...detail });
    }
    const groups = await getSalesGroups(session.companyId, date);
    return NextResponse.json(groups);
  } catch (err) {
    console.error("[GET /api/sales/groups]", err);
    return NextResponse.json(
      { error: "Gagal mengambil kumpulan penjualan." },
      { status: 500 },
    );
  }
}
