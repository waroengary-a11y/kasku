import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { hasPagePermission } from "@/lib/permissions";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { isProductVisibleInChannel } from "@/lib/channel-settings";
import {
  SelfOrderError,
  createSelfOrder,
  getPublicSelfOrderCompany,
  isSelfOrderQrisAvailable,
  listSelfOrdersForCashier,
  priceSelfOrderItems,
  validateSelfOrderCustomer,
  validateSelfOrderCustomerNote,
  type SelfOrderPaymentMethod,
} from "@/lib/self-order";
import { notifyNewSelfOrder } from "@/lib/push-notifications";
import { sendSelfOrderStageWhatsApp } from "@/lib/fonnte";
import { publicRequestOrigin } from "@/lib/request-origin";

// ─── Rate limit sederhana per IP (in-memory) ────────────────
// Keterbatasan: Map ini hidup per isolate Cloudflare Worker, jadi
// batas 10 order/10 menit berlaku per isolate, bukan global —
// penyerang yang tersebar ke banyak isolate bisa melewatinya.
// Ini rem spam kasar, bukan proteksi utama; proteksi sungguhan
// (mis. Turnstile / rate limit Cloudflare) di luar cakupan ini.
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const orderAttemptsByIp = new Map<string, number[]>();

function clientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

/** True bila IP ini masih boleh membuat pesanan; mencatat percobaan ini. */
function consumeRateLimit(ip: string): boolean {
  const now = Date.now();
  const recent = (orderAttemptsByIp.get(ip) ?? []).filter(
    (t) => now - t < RATE_LIMIT_WINDOW_MS
  );
  if (recent.length >= RATE_LIMIT_MAX) {
    orderAttemptsByIp.set(ip, recent);
    return false;
  }
  recent.push(now);
  orderAttemptsByIp.set(ip, recent);
  // Cegah Map membengkak oleh IP sekali lewat.
  if (orderAttemptsByIp.size > 5000) {
    for (const [key, times] of orderAttemptsByIp) {
      if (times.every((t) => now - t >= RATE_LIMIT_WINDOW_MS)) orderAttemptsByIp.delete(key);
    }
  }
  return true;
}

// POST /api/self-order/orders — PUBLIK (pickup, tanpa nomor meja).
// Body: { customerName, customerPhone, customerNote?,
//         paymentMethod: "QRIS"|"KASIR",
//         items: [{ productId, qty, variantOptionIds?, note? }] }
// Nama + telepon WAJIB; customerNote catatan global opsional
// (string, maks 300 karakter). Harga dihitung ulang server;
// harga klien diabaikan.
export async function POST(request: Request) {
  try {
    if (!consumeRateLimit(clientIp(request))) {
      return NextResponse.json(
        { error: "Terlalu banyak pesanan dari perangkat ini. Coba lagi beberapa menit lagi." },
        { status: 429 }
      );
    }

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("bad body");
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "Data pesanan tidak valid." }, { status: 400 });
    }

    const { customerName, customerPhone } = validateSelfOrderCustomer(body);
    const customerNote = validateSelfOrderCustomerNote(body.customerNote);

    const paymentMethod = body.paymentMethod;
    if (paymentMethod !== "QRIS" && paymentMethod !== "KASIR") {
      return NextResponse.json(
        { error: 'Metode pembayaran harus "QRIS" atau "KASIR".' },
        { status: 400 }
      );
    }

    const company = await getPublicSelfOrderCompany();
    if (!company) {
      return NextResponse.json({ error: "Toko belum tersedia." }, { status: 404 });
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    const requestedIds = [
      ...new Set(
        rawItems
          .map((it) =>
            it && typeof it === "object" ? (it as { productId?: unknown }).productId : undefined
          )
          .filter((id): id is string => typeof id === "string")
      ),
    ];
    const [settings, products] = await Promise.all([
      getChannelSettings(company.id),
      requestedIds.length
        ? prisma.product.findMany({
            where: { companyId: company.id, isSold: true, id: { in: requestedIds } },
            select: { id: true, name: true, sellPrice: true },
          })
        : Promise.resolve([]),
    ]);

    const { items, total } = priceSelfOrderItems(
      // Menu sembunyi di Offline (Pusat Harga) tidak bisa dipesan via
      // self order walau productId dikirim manual — diperlakukan sama
      // seperti produk tidak dijual.
      products
        .filter((p: { id: string }) => isProductVisibleInChannel(settings, p.id, "offline"))
        .map((p: { id: string; name: string; sellPrice: unknown }) => ({
          id: p.id,
          name: p.name,
          sellPrice: Number(p.sellPrice) || 0,
        })),
      settings,
      body.items
    );

    const order = await createSelfOrder({
      companyId: company.id,
      customerName,
      customerPhone,
      customerNote,
      paymentMethod: paymentMethod as SelfOrderPaymentMethod,
      items,
      total,
    });

    // Push realtime ke APK kasir/owner. Tidak pernah menggagalkan
    // pesanan (notifyNewSelfOrder menelan semua error-nya).
    await notifyNewSelfOrder({
      companyId: company.id,
      orderId: order.id,
      queueNo: order.queueNo,
      customerName: order.customerName,
      total: order.total,
      paymentMethod: order.paymentMethod,
    });

    // WhatsApp pertama ke pelanggan: pesanan sudah disampaikan ke
    // resto, mohon tunggu konfirmasi, disertai link tracking.
    // Idempoten per tahap; kegagalan tidak menggagalkan pesanan.
    await sendSelfOrderStageWhatsApp({
      companyId: company.id,
      order,
      stage: "terkirim",
      origin: publicRequestOrigin(request),
    }).catch((waErr) => console.error("[self-order WA terkirim]", waErr));

    return NextResponse.json(
      {
        id: order.id,
        queueNo: order.queueNo,
        customerNote: order.customerNote,
        total: order.total,
        paymentMethod: order.paymentMethod,
        status: order.status,
        trackingToken: order.trackingToken,
        qrisAvailable: await isSelfOrderQrisAvailable(company.id),
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof SelfOrderError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[POST /api/self-order/orders]", err);
    return NextResponse.json({ error: "Gagal membuat pesanan. Coba lagi." }, { status: 500 });
  }
}

// GET /api/self-order/orders — kasir/owner (sesi + izin pos).
// Pesanan company sesi: aktif (MENUNGGU_KONFIRMASI/DITERIMA/SIAP,
// createdAt asc) lalu SELESAI+DITOLAK hari ini. Status selalu
// status kontrak baru + rejectReason + wa per tahap.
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

    const orders = await listSelfOrdersForCashier(session.companyId);
    return NextResponse.json({ orders }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[GET /api/self-order/orders]", err);
    return NextResponse.json({ error: "Gagal memuat pesanan self order." }, { status: 500 });
  }
}
