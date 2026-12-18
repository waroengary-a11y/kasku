"use client";

// Panel "Pesanan Masuk" self order (pickup) di layar Kasir.
// Kontrak API:
//   GET   /api/self-order/orders            -> { orders: SelfOrder[] }
//   PATCH /api/self-order/orders/{id}       -> { action: "SELESAI", invoiceId } | { action: "BATALKAN" }
// Checkout memakai endpoint existing POST /api/pos/checkout dengan pola
// payload PosClient (channel offline), clientMutationId `self-order-{id}`
// agar idempoten bila tombol ditekan ulang / jaringan putus di tengah.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Banknote,
  BellRing,
  CheckCircle2,
  MessageCircle,
  Phone,
  QrCode,
  RefreshCw,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react";

export interface SelfOrderItem {
  productId: string;
  name: string;
  qty: number;
  unitPrice: number;
  discountRp: number;
  variantsLabel?: string | null;
  variantsExtraPrice?: number | null;
  note?: string | null;
}

export interface SelfOrder {
  id: string;
  queueNo: number | string;
  customerName: string;
  customerPhone?: string | null;
  items: SelfOrderItem[];
  total: number;
  paymentMethod: "QRIS" | "KASIR";
  status:
    | "MENUNGGU_VERIFIKASI"
    | "MENUNGGU_BAYAR_KASIR"
    | "SELESAI"
    | "DIBATALKAN";
  invoiceId?: string | null;
  waStatus?: string | null;
  waError?: string | null;
  createdAt: string;
}

const fmtRp = (n: number) => `Rp ${Math.round(n || 0).toLocaleString("id-ID")}`;

function waNumber(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, "");
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  return digits;
}

// Bunyi penanda sederhana via WebAudio (tanpa izin notifikasi browser).
// Browser bisa memblokir audio sebelum ada interaksi user — abaikan saja,
// badge berdenyut tetap jadi penanda visual.
function beep() {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [880, 1174].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      osc.type = "sine";
      gain.gain.setValueAtTime(0.12, ctx.currentTime + i * 0.18);
      gain.gain.exponentialRampToValueAtTime(
        0.001,
        ctx.currentTime + i * 0.18 + 0.16,
      );
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.18);
      osc.stop(ctx.currentTime + i * 0.18 + 0.17);
    });
    window.setTimeout(() => void ctx.close().catch(() => undefined), 600);
  } catch {
    // abaikan
  }
}

interface SelfOrderContextValue {
  waitingCount: number;
  flash: boolean;
  openPanel: () => void;
}

const SelfOrderContext = createContext<SelfOrderContextValue>({
  waitingCount: 0,
  flash: false,
  openPanel: () => undefined,
});

export function SelfOrderProvider({
  children,
  tunaiCashAccountId,
  qrisCashAccountId,
  isOwner,
  pageMode = false,
}: {
  children: ReactNode;
  /** true: panel tampil sebagai isi halaman /pesanan-masuk, bukan modal. */
  pageMode?: boolean;
  /** Akun kas untuk Tunai: akun shift aktif, fallback pilihan kas owner. */
  tunaiCashAccountId?: string;
  /** Akun hasil pemetaan pembayaran QRIS (channelSettings.paymentAccountMappings.QRIS). */
  qrisCashAccountId?: string;
  isOwner: boolean;
}) {
  const [orders, setOrders] = useState<SelfOrder[]>([]);
  const [panelOpen, setPanelOpen] = useState(pageMode);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [flash, setFlash] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState<{
    orderId: string;
    type: "qris-paid" | "cancel";
  } | null>(null);
  const [payChoiceId, setPayChoiceId] = useState<string | null>(null);
  const prevCountRef = useRef<number | null>(null);
  // ID pesanan menunggu yang sudah pernah dinotifikasi — bunyi/toast
  // hanya untuk pesanan yang benar-benar baru, tidak berulang tiap polling.
  const knownIdsRef = useRef<Set<string> | null>(null);
  const [toast, setToast] = useState<SelfOrder | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  const waiting = orders
    .filter(
      (o) =>
        o.status === "MENUNGGU_VERIFIKASI" ||
        o.status === "MENUNGGU_BAYAR_KASIR",
    )
    .sort(
      (a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );

  const finished = orders.filter((o) => o.status === "SELESAI");

  async function resendWhatsApp(order: SelfOrder) {
    setBusyId(order.id);
    try {
      const res = await fetch(`/api/self-order/orders/${order.id}/wa-resend`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setOrderError(order.id, data.error || "Gagal mengirim ulang WhatsApp.");
      }
      await fetchOrders();
    } catch {
      setOrderError(order.id, "Terjadi kesalahan jaringan.");
    } finally {
      setBusyId(null);
    }
  }

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/self-order/orders", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadError(data.error || "Gagal memuat pesanan masuk.");
        return;
      }
      setLoadError("");
      const list: SelfOrder[] = Array.isArray(data.orders) ? data.orders : [];
      const count = list.filter(
        (o) =>
          o.status === "MENUNGGU_VERIFIKASI" ||
          o.status === "MENUNGGU_BAYAR_KASIR",
      ).length;
      const waitingList = list.filter(
        (o) =>
          o.status === "MENUNGGU_VERIFIKASI" ||
          o.status === "MENUNGGU_BAYAR_KASIR",
      );
      if (knownIdsRef.current === null) {
        // Muat pertama: catat yang sudah ada tanpa notifikasi.
        knownIdsRef.current = new Set(waitingList.map((o) => o.id));
      } else {
        const fresh = waitingList.filter(
          (o) => !knownIdsRef.current!.has(o.id),
        );
        if (fresh.length > 0) {
          fresh.forEach((o) => knownIdsRef.current!.add(o.id));
          beep();
          setFlash(true);
          if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
          flashTimerRef.current = window.setTimeout(() => setFlash(false), 4000);
          setToast(fresh[fresh.length - 1]);
          if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
          toastTimerRef.current = window.setTimeout(() => setToast(null), 15000);
        }
      }
      prevCountRef.current = count;
      setOrders(list);
    } catch {
      setLoadError("Terjadi kesalahan jaringan saat memuat pesanan masuk.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchOrders();
    const timer = window.setInterval(() => void fetchOrders(), 15000);
    return () => window.clearInterval(timer);
  }, [fetchOrders]);

  const openPanel = useCallback(() => {
    setPanelOpen(true);
    setFlash(false);
    void fetchOrders();
  }, [fetchOrders]);

  function setOrderError(orderId: string, message: string) {
    setErrorById((prev) => ({ ...prev, [orderId]: message }));
  }

  async function patchOrder(
    order: SelfOrder,
    body: { action: "SELESAI"; invoiceId: string } | { action: "BATALKAN" },
  ): Promise<boolean> {
    const res = await fetch(`/api/self-order/orders/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setOrderError(
        order.id,
        data.error || "Gagal memperbarui status pesanan.",
      );
      return false;
    }
    return true;
  }

  // Checkout pola PosClient: channel offline, harga satuan item sudah
  // termasuk tambahan variasi (customPrice di keranjang kasir). Bila
  // unitPrice dari API ternyata sudah termasuk variantsExtraPrice, total
  // pesanan dipakai sebagai penentu agar tidak dobel hitung.
  async function checkoutOrder(order: SelfOrder, method: "Tunai" | "QRIS") {
    const cashAccountId =
      method === "Tunai" ? tunaiCashAccountId : qrisCashAccountId;
    if (!cashAccountId) {
      setOrderError(
        order.id,
        method === "Tunai"
          ? isOwner
            ? "Belum ada akun kas tunai. Tambahkan akun kas di Kas & Bank sebelum berjualan."
            : "Akun kas shift belum tersedia. Buka shift dengan akun kas yang sesuai."
          : "Metode QRIS belum dipetakan. Minta owner mengaturnya di Pemetaan Pembayaran POS.",
      );
      return;
    }

    const sumWith = (withExtra: boolean) =>
      order.items.reduce(
        (sum, it) =>
          sum +
          Math.max(
            0,
            it.unitPrice +
              (withExtra ? it.variantsExtraPrice || 0 : 0) -
              (it.discountRp || 0),
          ) *
            it.qty,
        0,
      );
    const withExtra =
      Math.abs(sumWith(true) - order.total) <=
      Math.abs(sumWith(false) - order.total);

    const notes = [
      "Self Order Pickup",
      `Antrian ${order.queueNo}`,
      order.customerName,
      order.customerPhone || undefined,
    ]
      .filter(Boolean)
      .join(" · ");

    setBusyId(order.id);
    setOrderError(order.id, "");
    try {
      const res = await fetch("/api/pos/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cashAccountId,
          paymentMethod: method,
          clientMutationId: `self-order-${order.id}`,
          tenderedAmount: order.total,
          channelId: "offline",
          channel: "Offline / Dine In",
          extraDiscount: 0,
          deliverySubsidy: 0,
          notes,
          items: order.items.map((it) => ({
            productId: it.productId,
            qty: it.qty,
            unitPrice: it.unitPrice + (withExtra ? it.variantsExtraPrice || 0 : 0),
            discountRp: it.discountRp || 0,
            variantsLabel:
              [
                it.variantsLabel || undefined,
                it.note ? `Catatan: ${it.note}` : undefined,
              ]
                .filter(Boolean)
                .join(", ") || undefined,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Error server apa adanya (mis. shift belum dibuka); pesanan tetap menunggu.
        setOrderError(order.id, data.error || "Gagal memproses transaksi kasir.");
        return;
      }
      const invoiceId: string | undefined = data.invoice?.id;
      if (!invoiceId) {
        setOrderError(
          order.id,
          "Checkout berhasil tetapi invoiceId tidak ditemukan di respons server. Pesanan belum ditandai selesai.",
        );
        return;
      }
      const ok = await patchOrder(order, { action: "SELESAI", invoiceId });
      if (ok) {
        setConfirm(null);
        setPayChoiceId(null);
        await fetchOrders();
      }
    } catch {
      setOrderError(order.id, "Terjadi kesalahan jaringan.");
    } finally {
      setBusyId(null);
    }
  }

  async function cancelOrder(order: SelfOrder) {
    setBusyId(order.id);
    setOrderError(order.id, "");
    try {
      const ok = await patchOrder(order, { action: "BATALKAN" });
      if (ok) {
        setConfirm(null);
        setPayChoiceId(null);
        await fetchOrders();
      }
    } catch {
      setOrderError(order.id, "Terjadi kesalahan jaringan.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <SelfOrderContext.Provider
      value={{ waitingCount: waiting.length, flash, openPanel }}
    >
      {children}

      {toast && !panelOpen && (
        <button
          type="button"
          onClick={() => {
            setToast(null);
            openPanel();
          }}
          className="print:hidden fixed inset-x-3 top-3 z-[80] mx-auto flex w-auto max-w-md items-center gap-3 rounded-2xl bg-[#1d4ed8] px-4 py-3 text-left text-white shadow-2xl animate-pulse"
          aria-label="Buka pesanan masuk"
        >
          <ShoppingBag size={22} className="shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-extrabold">
              Pesanan self order baru #{toast.queueNo} — {toast.customerName}
            </span>
            <span className="block text-xs text-blue-100">
              {fmtRp(toast.total)} ·{" "}
              {toast.paymentMethod === "QRIS"
                ? "QRIS, menunggu verifikasi"
                : "Bayar di kasir"}{" "}
              · ketuk untuk membuka
            </span>
          </span>
        </button>
      )}

      {(pageMode || panelOpen) && (
        <div
          className={pageMode ? "print:hidden" : "print:hidden fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/50 p-0 sm:items-center sm:p-4"}
          onMouseDown={(event) => {
            if (!pageMode && event.target === event.currentTarget) setPanelOpen(false);
          }}
        >
          <section
            role={pageMode ? undefined : "dialog"}
            aria-modal={pageMode ? undefined : true}
            aria-labelledby="self-order-title"
            className={pageMode ? "flex w-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" : "flex max-h-[88vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-w-2xl sm:rounded-2xl"}
          >
            <header className="flex items-start justify-between gap-3 border-b border-slate-200 p-4 sm:p-5">
              <div>
                <h2
                  id="self-order-title"
                  className="flex items-center gap-2 text-lg font-bold text-slate-900"
                >
                  <ShoppingBag size={20} className="text-blue-600" />
                  Pesanan Masuk
                  {waiting.length > 0 && (
                    <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-extrabold text-white">
                      {waiting.length}
                    </span>
                  )}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Self order pickup yang menunggu verifikasi / pembayaran di
                  kasir.
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void fetchOrders()}
                  disabled={loading}
                  className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                  aria-label="Muat ulang pesanan masuk"
                >
                  <RefreshCw size={18} className={loading ? "animate-spin" : ""} />
                </button>
                {!pageMode && (
                <button
                  type="button"
                  onClick={() => setPanelOpen(false)}
                  className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
                  aria-label="Tutup"
                >
                  <X size={19} />
                </button>
                )}
              </div>
            </header>

            <div className="overflow-y-auto p-3 sm:p-5">
              {loadError && (
                <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                  {loadError}
                </div>
              )}
              {waiting.length === 0 ? (
                <div className="px-4 py-12 text-center">
                  <CheckCircle2 className="mx-auto mb-3 text-slate-300" size={30} />
                  <p className="font-semibold text-slate-700">
                    Tidak ada pesanan menunggu
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    Pesanan self order baru akan muncul di sini.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {waiting.map((order) => {
                    const busy = busyId === order.id;
                    const orderError = errorById[order.id];
                    const confirming =
                      confirm?.orderId === order.id ? confirm.type : null;
                    return (
                      <article
                        key={order.id}
                        className="rounded-2xl border border-slate-200 p-3 sm:p-4"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-lg bg-blue-600 px-2 py-0.5 text-sm font-extrabold text-white">
                                #{order.queueNo}
                              </span>
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                                Pickup
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                  order.paymentMethod === "QRIS"
                                    ? "bg-violet-100 text-violet-800"
                                    : "bg-slate-100 text-slate-700"
                                }`}
                              >
                                {order.paymentMethod === "QRIS"
                                  ? "QRIS · menunggu verifikasi"
                                  : "Bayar di kasir"}
                              </span>
                            </div>
                            <p className="mt-1.5 truncate text-sm font-bold text-slate-900">
                              {order.customerName}
                            </p>
                            {order.customerPhone && (
                              <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                                <a
                                  href={`tel:${order.customerPhone}`}
                                  className="inline-flex items-center gap-1 font-semibold text-blue-700"
                                >
                                  <Phone size={12} />
                                  {order.customerPhone}
                                </a>
                                <a
                                  href={`https://wa.me/${waNumber(order.customerPhone)}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 font-semibold text-emerald-700"
                                >
                                  <MessageCircle size={12} />
                                  WhatsApp
                                </a>
                              </p>
                            )}
                            <p className="mt-0.5 text-[11px] text-slate-400">
                              {new Date(order.createdAt).toLocaleString(
                                "id-ID",
                                {
                                  day: "2-digit",
                                  month: "short",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                },
                              )}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-[11px] text-slate-400">Total</p>
                            <p className="text-base font-extrabold text-slate-900">
                              {fmtRp(order.total)}
                            </p>
                          </div>
                        </div>

                        <ul className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-sm text-slate-700">
                          {order.items.map((it, idx) => (
                            <li key={`${it.productId}-${idx}`}>
                              <span className="font-semibold">
                                {it.qty}× {it.name}
                              </span>
                              {it.variantsLabel && (
                                <span className="text-slate-500">
                                  {" "}
                                  [{it.variantsLabel}]
                                </span>
                              )}
                              {it.note && (
                                <span className="block text-xs italic text-slate-500">
                                  Catatan: {it.note}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>

                        {orderError && (
                          <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
                            {orderError}
                          </div>
                        )}

                        {confirming === "qris-paid" ? (
                          <div className="mt-3 rounded-xl bg-violet-50 p-3">
                            <p className="text-sm font-semibold text-slate-800">
                              Pastikan pembayaran QRIS {fmtRp(order.total)}{" "}
                              sudah masuk. Tandai sudah dibayar?
                            </p>
                            <div className="mt-2 flex gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void checkoutOrder(order, "QRIS")}
                                className="min-h-11 flex-1 rounded-xl bg-violet-600 px-3 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50"
                              >
                                {busy ? "Memproses…" : "Ya, Sudah Dibayar"}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirm(null)}
                                className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                Kembali
                              </button>
                            </div>
                          </div>
                        ) : confirming === "cancel" ? (
                          <div className="mt-3 rounded-xl bg-rose-50 p-3">
                            <p className="text-sm font-semibold text-slate-800">
                              Batalkan pesanan antrian #{order.queueNo} (
                              {order.customerName})?
                            </p>
                            <div className="mt-2 flex gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void cancelOrder(order)}
                                className="min-h-11 flex-1 rounded-xl bg-rose-600 px-3 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                              >
                                {busy ? "Memproses…" : "Ya, Batalkan"}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirm(null)}
                                className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                Kembali
                              </button>
                            </div>
                          </div>
                        ) : payChoiceId === order.id ? (
                          <div className="mt-3">
                            <p className="mb-2 text-sm font-semibold text-slate-800">
                              Terima pembayaran {fmtRp(order.total)} via:
                            </p>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void checkoutOrder(order, "Tunai")}
                                className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                              >
                                <Banknote size={16} />
                                {busy ? "Memproses…" : "Tunai"}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void checkoutOrder(order, "QRIS")}
                                className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-3 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50"
                              >
                                <QrCode size={16} />
                                {busy ? "Memproses…" : "QRIS"}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setPayChoiceId(null)}
                                className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                Kembali
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-3 flex gap-2">
                            {order.paymentMethod === "QRIS" ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  setConfirm({
                                    orderId: order.id,
                                    type: "qris-paid",
                                  })
                                }
                                className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-3 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50"
                              >
                                <QrCode size={16} />
                                Sudah Dibayar
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setPayChoiceId(order.id)}
                                className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                              >
                                <Banknote size={16} />
                                Terima Pembayaran
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setConfirm({ orderId: order.id, type: "cancel" })
                              }
                              className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-rose-200 px-3 text-sm font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                            >
                              <Trash2 size={15} />
                              Batalkan
                            </button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
              {finished.length > 0 && (
                <div className="mt-5">
                  <p className="mb-2 text-xs font-extrabold uppercase tracking-wide text-slate-400">
                    Selesai hari ini
                  </p>
                  <div className="space-y-2">
                    {finished.map((order) => (
                      <div key={order.id} className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="rounded-lg bg-slate-700 px-2 py-0.5 font-extrabold text-white">#{order.queueNo}</span>
                          <span className="font-bold text-slate-800">{order.customerName}</span>
                          <span className="text-slate-500">{fmtRp(order.total)}</span>
                          {order.waStatus === "TERKIRIM" ? (
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">WhatsApp terkirim</span>
                          ) : order.waStatus === "GAGAL" ? (
                            <span className="rounded-full bg-rose-100 px-2 py-0.5 font-bold text-rose-700">WhatsApp gagal</span>
                          ) : (
                            <span className="rounded-full bg-slate-200 px-2 py-0.5 font-bold text-slate-600">WhatsApp belum terkirim</span>
                          )}
                        </div>
                        {order.waStatus === "GAGAL" && order.waError && (
                          <p className="mt-1 text-[11px] text-rose-600">{order.waError}</p>
                        )}
                        {errorById[order.id] && (
                          <p className="mt-1 text-[11px] text-rose-600">{errorById[order.id]}</p>
                        )}
                        {order.waStatus !== "TERKIRIM" && (
                          <button type="button" disabled={busyId === order.id}
                            onClick={() => void resendWhatsApp(order)}
                            className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
                            <MessageCircle size={14} />
                            {busyId === order.id ? "Mengirim…" : "Kirim WhatsApp"}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </SelfOrderContext.Provider>
  );
}

/**
 * Tombol "Pesanan Masuk (n)".
 * variant "mobile": pil putih di header biru mobile.
 * variant "desktop": tombol outline di top bar desktop.
 */
export function SelfOrderTrigger({
  variant,
}: {
  variant: "mobile" | "desktop";
}) {
  const { waitingCount, flash, openPanel } = useContext(SelfOrderContext);
  if (variant === "mobile") {
    return (
      <button
        type="button"
        onClick={openPanel}
        aria-label={`Pesanan Masuk (${waitingCount})`}
        className={`relative flex shrink-0 items-center gap-1.5 rounded-full px-3 py-2 text-xs font-extrabold transition active:scale-95 ${
          flash
            ? "animate-pulse bg-rose-500 text-white"
            : "bg-white/20 text-white"
        }`}
      >
        {flash ? <BellRing size={15} /> : <ShoppingBag size={15} />}
        <span>Pesanan Masuk</span>
        {waitingCount > 0 && (
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-extrabold text-white ring-2 ring-white/70">
            {waitingCount}
          </span>
        )}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={openPanel}
      aria-label={`Pesanan Masuk (${waitingCount})`}
      className={`relative flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
        flash
          ? "animate-pulse border-rose-300 bg-rose-50 text-rose-700"
          : waitingCount > 0
            ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
      }`}
    >
      {flash ? <BellRing size={15} /> : <ShoppingBag size={15} />}
      <span>Pesanan Masuk ({waitingCount})</span>
      {waitingCount > 0 && (
        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-extrabold text-white">
          {waitingCount}
        </span>
      )}
    </button>
  );
}

/**
 * Badge jumlah pesanan menunggu untuk nav (bottom nav mobile + sidebar
 * desktop). Polling diam 15 detik; bunyi/toast tetap dari SelfOrderProvider
 * di layar Kasir / halaman Pesanan Masuk agar tidak dobel.
 */
export function SelfOrderNavBadge({ className = "" }: { className?: string }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/self-order/orders", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        const list: SelfOrder[] = Array.isArray(data.orders) ? data.orders : [];
        if (alive) {
          setCount(
            list.filter(
              (o) =>
                o.status === "MENUNGGU_VERIFIKASI" ||
                o.status === "MENUNGGU_BAYAR_KASIR",
            ).length,
          );
        }
      } catch {
        // diam: badge bukan jalur kritis
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 15000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);
  if (count === 0) return null;
  return (
    <span
      aria-label={`${count} pesanan menunggu`}
      className={`flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-extrabold text-white ${className}`}
    >
      {count}
    </span>
  );
}
