import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission } from "@/lib/permissions";
import {
  getSalesGroupDetail,
  getSalesGroups,
  normalizeSalesDateRange,
  SALES_GROUP_CHANNELS,
  type SalesGroupChannelId,
} from "@/lib/sales-groups";

// Kumpulan Penjualan per channel dalam rentang tanggal (pola Kledo):
// GET ?from=YYYY-MM-DD&to=YYYY-MM-DD mengembalikan grup
// Offline/GoFood/GrabFood/ShopeeFood + Tagihan Manual (total server
// aggregate) beserta from/to (date=from untuk kompatibilitas).
// ?all=1 = Semua Tanggal, ?date=YYYY-MM-DD lama = satu tanggal,
// tanpa parameter = bawaan 1 tahun terakhir. Tambah
// &channel=offline|gofood|grabfood|shopeefood|manual&cursor= untuk
// rincian transaksi grup itu, 50/halaman keyset.
// Format tanggal salah atau from sesudah to = 400.
// Izin: Owner atau permission sales.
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
    const normalized = normalizeSalesDateRange({
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
      date: url.searchParams.get("date"),
      all: url.searchParams.get("all"),
    });
    if (!normalized.ok) {
      return NextResponse.json({ error: normalized.error }, { status: 400 });
    }
    const range = normalized.range;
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
        range,
        channel as SalesGroupChannelId,
        url.searchParams.get("cursor"),
      );
      return NextResponse.json({
        date: range.from ?? range.to,
        from: range.from,
        to: range.to,
        channel,
        ...detail,
      });
    }
    const groups = await getSalesGroups(session.companyId, range);
    return NextResponse.json(groups);
  } catch (err) {
    console.error("[GET /api/sales/groups]", err);
    return NextResponse.json(
      { error: "Gagal mengambil kumpulan penjualan." },
      { status: 500 },
    );
  }
}
