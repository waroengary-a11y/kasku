import {
  Check,
  Clock,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  ShoppingCart,
  Store,
  X,
} from "lucide-react";
import { prisma } from "@/lib/prisma";
import {
  SELF_ORDER_STATUS,
  getResolvedSelfOrderLocation,
  getSelfOrderByTrackingToken,
  maskCustomerPhone,
  type SelfOrder,
} from "@/lib/self-order";

// Halaman tracking pesanan pelanggan (publik, tanpa login, tanpa
// tombol masuk). Link-nya memakai token acak per pesanan yang
// dikirim lewat WhatsApp Fonnte ({tracking}) dan tombol Lacak
// Pesanan di layar sukses. Data minimal: nomor telepon pelanggan
// disamarkan, tidak ada data pesanan lain.
export const dynamic = "force-dynamic";

const fmtRp = (n: number) => `Rp ${Math.round(n || 0).toLocaleString("id-ID")}`;

function formatJam(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

/** QRIS lunas sejak kasir menerima; bayar di kasir lunas saat selesai. */
function isPaid(order: SelfOrder): boolean {
  if (order.status === SELF_ORDER_STATUS.SELESAI) return true;
  return (
    order.paymentMethod === "QRIS" &&
    (order.status === SELF_ORDER_STATUS.DITERIMA ||
      order.status === SELF_ORDER_STATUS.SIAP)
  );
}

const STATUS_LABEL: Record<SelfOrder["status"], string> = {
  MENUNGGU_KONFIRMASI: "Menunggu Konfirmasi Kasir",
  DITERIMA: "Pesanan Diterima — Sedang Disiapkan",
  SIAP: "Pesanan Siap Diambil",
  SELESAI: "Selesai — Sudah Diserahkan",
  DITOLAK: "Pesanan Ditolak",
};

type StepState = "done" | "active" | "todo" | "rejected";

function timelineSteps(order: SelfOrder): Array<{ label: string; state: StepState }> {
  const s = order.status;
  if (s === SELF_ORDER_STATUS.DITOLAK) {
    return [
      { label: "Pesanan Terkirim", state: "done" },
      { label: "Pesanan Ditolak", state: "rejected" },
    ];
  }
  const rank =
    s === SELF_ORDER_STATUS.MENUNGGU_KONFIRMASI
      ? 0
      : s === SELF_ORDER_STATUS.DITERIMA
        ? 1
        : s === SELF_ORDER_STATUS.SIAP
          ? 2
          : 3;
  const labels = [
    "Pesanan Terkirim",
    "Pesanan Diterima",
    "Siap Diambil",
    "Selesai / Diserahkan",
  ];
  return labels.map((label, i) => ({
    label,
    state: i < rank ? "done" : i === rank ? (rank === 3 ? "done" : "active") : "todo",
  }));
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-[#eef2ff] text-slate-900">
      <div className="mx-auto w-full max-w-[560px]">{children}</div>
    </div>
  );
}

export default async function TrackingPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const order = await getSelfOrderByTrackingToken(token).catch(() => null);

  if (!order) {
    return (
      <Shell>
        <main className="px-4 py-10">
          <section className="rounded-3xl bg-white p-6 text-center shadow-sm">
            <p className="text-lg font-extrabold">Pesanan tidak ditemukan</p>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Link tracking ini tidak valid atau sudah tidak berlaku. Periksa
              lagi link dari WhatsApp kamu, atau hubungi kasir resto.
            </p>
          </section>
        </main>
      </Shell>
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

  const paid = isPaid(order);
  const steps = timelineSteps(order);
  const showLocation =
    order.status === SELF_ORDER_STATUS.SIAP ||
    order.status === SELF_ORDER_STATUS.SELESAI;

  return (
    <Shell>
      <header className="bg-[#1d4ed8] px-4 pb-5 pt-[calc(1rem+env(safe-area-inset-top))] text-white">
        <h1 className="flex items-center gap-2 text-xl font-extrabold leading-tight">
          <Store size={22} className="shrink-0" />
          <span className="truncate">{company?.name || "Lacak Pesanan"}</span>
        </h1>
        <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[12px] font-extrabold text-[#1d4ed8]">
          <ShoppingCart size={13} /> Pickup — Ambil di Kasir
        </span>
      </header>

      <main className="space-y-4 px-4 py-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <section className="rounded-3xl bg-white p-5 text-center shadow-sm">
          <p className="text-[13px] font-semibold uppercase tracking-wide text-slate-400">
            Nomor Antrian
          </p>
          <p className="text-6xl font-extrabold leading-tight text-[#1d4ed8]">
            {order.queueNo}
          </p>
          <p
            className={`mt-2 inline-flex rounded-full px-3 py-1 text-sm font-extrabold ${
              order.status === SELF_ORDER_STATUS.DITOLAK
                ? "bg-red-100 text-red-700"
                : order.status === SELF_ORDER_STATUS.SIAP
                  ? "bg-green-100 text-green-700"
                  : "bg-[#dbeafe] text-[#1d4ed8]"
            }`}
          >
            {STATUS_LABEL[order.status]}
          </p>
          <p className="mt-2 text-[13px] text-slate-500">
            Pesanan masuk {formatJam(order.createdAt)} WIB
          </p>
          {order.status === SELF_ORDER_STATUS.DITOLAK && order.rejectReason && (
            <p className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700">
              Alasan: {order.rejectReason}
            </p>
          )}

          {/* Timeline tahap */}
          <ol className="mt-5 space-y-0 text-left">
            {steps.map((step, i) => (
              <li key={step.label} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                      step.state === "done"
                        ? "bg-green-600 text-white"
                        : step.state === "active"
                          ? "bg-[#1d4ed8] text-white"
                          : step.state === "rejected"
                            ? "bg-red-600 text-white"
                            : "bg-slate-200 text-slate-400"
                    }`}
                  >
                    {step.state === "done" ? (
                      <Check size={16} />
                    ) : step.state === "rejected" ? (
                      <X size={16} />
                    ) : (
                      <Clock size={16} />
                    )}
                  </span>
                  {i < steps.length - 1 && (
                    <span
                      className={`w-0.5 flex-1 ${
                        step.state === "done" ? "bg-green-600" : "bg-slate-200"
                      }`}
                      style={{ minHeight: 22 }}
                    />
                  )}
                </div>
                <p
                  className={`pb-5 pt-1 text-[15px] ${
                    step.state === "todo"
                      ? "font-semibold text-slate-400"
                      : "font-extrabold text-slate-900"
                  }`}
                >
                  {step.label}
                  {step.state === "active" && (
                    <span className="ml-2 rounded-full bg-[#dbeafe] px-2 py-0.5 text-[11px] font-extrabold text-[#1d4ed8]">
                      SEKARANG
                    </span>
                  )}
                </p>
              </li>
            ))}
          </ol>

          <a
            href={`/tracking/${token}`}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border-2 border-[#1d4ed8] py-3 text-[15px] font-extrabold text-[#1d4ed8] active:bg-[#dbeafe]"
          >
            <RefreshCw size={16} />
            Perbarui Status
          </a>
        </section>

        <section className="rounded-3xl bg-white p-5 shadow-sm">
          <h2 className="text-base font-extrabold">Detail Pesanan</h2>
          <div className="mt-3 space-y-1 text-sm">
            <p className="flex justify-between gap-3">
              <span className="text-slate-500">Nama</span>
              <span className="font-bold">{order.customerName}</span>
            </p>
            <p className="flex justify-between gap-3">
              <span className="text-slate-500">Nomor Telepon</span>
              <span className="font-bold">{maskCustomerPhone(order.customerPhone)}</span>
            </p>
          </div>

          <ul className="mt-4 space-y-3 border-t border-slate-100 pt-4">
            {order.items.map((it, idx) => {
              const lineTotal =
                (it.unitPrice - it.discountRp + it.variantsExtraPrice) * it.qty;
              return (
                <li key={`${it.productId}-${idx}`} className="flex justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold">
                      {it.qty}x {it.name}
                    </p>
                    {it.variantsLabel && (
                      <p className="text-[13px] text-slate-500">{it.variantsLabel}</p>
                    )}
                    {it.note && (
                      <p className="text-[13px] italic text-slate-500">
                        Catatan: {it.note}
                      </p>
                    )}
                  </div>
                  <p className="shrink-0 text-sm font-bold">{fmtRp(lineTotal)}</p>
                </li>
              );
            })}
          </ul>

          {order.customerNote && (
            <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <span className="font-extrabold">Catatan kamu:</span> {order.customerNote}
            </p>
          )}

          <div className="mt-4 space-y-1 border-t border-slate-100 pt-4 text-sm">
            <p className="flex justify-between gap-3">
              <span className="text-slate-500">Total</span>
              <span className="text-base font-extrabold text-[#1d4ed8]">
                {fmtRp(order.total)}
              </span>
            </p>
            <p className="flex justify-between gap-3">
              <span className="text-slate-500">Pembayaran</span>
              <span className="font-bold">
                {order.paymentMethod === "QRIS" ? "QRIS" : "Bayar di Kasir"}
              </span>
            </p>
            <p className="flex justify-between gap-3">
              <span className="text-slate-500">Status Bayar</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[12px] font-extrabold ${
                  paid ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
                }`}
              >
                {paid ? "LUNAS" : "BELUM BAYAR"}
              </span>
            </p>
          </div>
        </section>

        {showLocation && (location?.address || location?.mapsUrl) && (
          <section className="rounded-3xl bg-white p-5 shadow-sm">
            <p className="flex items-start gap-1.5 text-sm font-bold">
              <MapPin size={16} className="mt-0.5 shrink-0 text-[#1d4ed8]" />
              <span>Ambil pesanan di {company?.name || "resto"}</span>
            </p>
            {location?.address && (
              <p className="mt-1 pl-[22px] text-sm leading-snug text-slate-600">
                {location.address}
              </p>
            )}
            {location?.mapsUrl && (
              <a
                href={location.mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#1d4ed8] py-3 text-[15px] font-extrabold text-white active:bg-[#1e40af]"
              >
                <Navigation size={17} />
                Petunjuk Arah
              </a>
            )}
          </section>
        )}

        {company?.phone && (
          <a
            href={`tel:${company.phone.replace(/[^0-9+]/g, "")}`}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-white py-3.5 text-[15px] font-extrabold text-[#1d4ed8] shadow-sm active:bg-[#dbeafe]"
          >
            <Phone size={17} />
            Hubungi Resto
          </a>
        )}
      </main>
    </Shell>
  );
}
