import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  SELF_ORDER_STATUS,
  getResolvedSelfOrderLocation,
  getSelfOrderByTrackingToken,
  maskCustomerPhone,
  type SelfOrder,
} from "@/lib/self-order";

// GET /api/self-order/tracking/[token] — PUBLIK (tanpa login).
// Data yang sama persis dengan yang dulu dirender SSR halaman
// /tracking/[token], supaya halaman tracking bisa jadi client fetch
// (statis di Cloudflare Pages) dan API tetap di Worker ini.
// Token acak 192-bit per pesanan; nomor telepon pelanggan hanya
// dikirim tersamar, tidak ada companyId/invoiceId/waLog/token di
// respons. Hanya SELECT (nol tulisan data pesanan).

/** QRIS lunas sejak kasir menerima; bayar di kasir lunas saat selesai. */
function isPaid(order: SelfOrder): boolean {
  if (order.status === SELF_ORDER_STATUS.SELESAI) return true;
  return (
    order.paymentMethod === "QRIS" &&
    (order.status === SELF_ORDER_STATUS.DITERIMA ||
      order.status === SELF_ORDER_STATUS.SIAP)
  );
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params;
    const order = await getSelfOrderByTrackingToken(token).catch(() => null);
    if (!order) {
      return NextResponse.json(
        { error: "Pesanan tidak ditemukan." },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }

    const company = (await prisma.company
      .findUnique({
        where: { id: order.companyId },
        select: { name: true, address: true, phone: true },
      })
      .catch(() => null)) as
      | { name: string; address: string | null; phone: string | null }
      | null;
    const location = company
      ? await getResolvedSelfOrderLocation({
          companyId: order.companyId,
          companyName: company.name,
          companyAddress: company.address,
        }).catch(() => null)
      : null;

    return NextResponse.json(
      {
        order: {
          queueNo: order.queueNo,
          status: order.status,
          createdAt: order.createdAt,
          rejectReason: order.rejectReason,
          customerName: order.customerName,
          customerPhoneMasked: maskCustomerPhone(order.customerPhone),
          customerNote: order.customerNote,
          items: order.items.map((it) => ({
            productId: it.productId,
            name: it.name,
            qty: it.qty,
            unitPrice: it.unitPrice,
            discountRp: it.discountRp,
            variantsLabel: it.variantsLabel,
            variantsExtraPrice: it.variantsExtraPrice,
            note: it.note,
          })),
          total: order.total,
          paymentMethod: order.paymentMethod,
          paid: isPaid(order),
        },
        company: company ? { name: company.name, phone: company.phone } : null,
        location: location
          ? { address: location.address, mapsUrl: location.mapsUrl }
          : null,
      },
      // Status pesanan berubah per tahap kasir: jangan di-cache.
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[GET /api/self-order/tracking/[token]]", err);
    return NextResponse.json(
      { error: "Gagal memuat status pesanan." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
