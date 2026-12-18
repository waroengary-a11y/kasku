"use client";

// Panel "Pesanan Masuk" self order (pickup) di layar Kasir +
// halaman /pesanan-masuk. Alur final:
//   MENUNGGU_KONFIRMASI --Pesanan Diterima--> DITERIMA
//   MENUNGGU_KONFIRMASI --Ditolak (alasan opsional)--> DITOLAK
//   DITERIMA --Pesanan Siap--> SIAP
//   SIAP --Dibayar & Diserahkan (Tunai/QRIS)--> SELESAI  [bayar di kasir]
//   SIAP --Diserahkan--> SELESAI                          [QRIS di muka]
// Titik checkout /api/pos/checkout (clientMutationId self-order-{id}):
// QRIS di muka saat menerima ("Sudah Dibayar & Terima", sudah lunas),
// bayar di kasir saat SIAP diserahkan. Tidak pernah checkout dua kali:
// pesanan ber-invoiceId dianggap sudah lunas.
// Kontrak API:
//   GET   /api/self-order/orders            -> { orders: SelfOrder[] }
//   PATCH /api/self-order/orders/{id}       -> { status, invoiceId?, rejectReason? }
//   POST  /api/self-order/orders/{id}/wa-resend -> { stage }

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

export type SelfOrderStatus =
  | "MENUNGGU_KONFIRMASI"
  | "DITERIMA"
  | "SIAP"
  | "SELESAI"
  | "DITOLAK";

export type SelfOrderWaStage = "diterima" | "ditolak" | "siap" | "lunasDiserahkan";

export interface SelfOrderWaEntry {
  status: "MENGIRIM" | "TERKIRIM" | "GAGAL";
  error: string | null;
  at: string;
}

export interface SelfOrder {
  id: string;
  queueNo: number | string;
  customerName: string;
  customerPhone?: string | null;
  items: SelfOrderItem[];
  total: number;
  paymentMethod: "QRIS" | "KASIR";
  status: SelfOrderStatus | string;
  invoiceId?: string | null;
  rejectReason?: string | null;
  wa?: Partial<Record<SelfOrderWaStage, SelfOrderWaEntry>>;
  waLog?: Partial<Record<SelfOrderWaStage, SelfOrderWaEntry>>;
  waStatus?: string | null;
  waError?: string | null;
  createdAt: string;
}

/** Status lama dari server lama tetap tampil benar. */
function normalizeStatus(order: SelfOrder): SelfOrderStatus {
  switch (order.status) {
    case "DITERIMA":
    case "SIAP":
    case "SELESAI":
      return order.status;
    case "DITOLAK":
    case "BATAL":
      return "DITOLAK";
    default:
      return "MENUNGGU_KONFIRMASI";
  }
}

const STATUS_LABEL: Record<SelfOrderStatus, string> = {
  MENUNGGU_KONFIRMASI: "Menunggu Konfirmasi",
  DITERIMA: "Disiapkan",
  SIAP: "Siap Diambil",
  SELESAI: "Selesai",
  DITOLAK: "Ditolak",
};

const WA_STAGE_LABEL: Record<SelfOrderWaStage, string> = {
  diterima: "WA Diterima",
  ditolak: "WA Ditolak",
  siap: "WA Siap",
  lunasDiserahkan: "WA Lunas & Diserahkan",
};

/** Tahap WA yang sudah seharusnya terkirim untuk status ini. */
function waStagesReached(order: SelfOrder): SelfOrderWaStage[] {
  const byStatus: Record<SelfOrderStatus, SelfOrderWaStage[]> = {
    MENUNGGU_KONFIRMASI: [],
    DITERIMA: ["diterima"],
    SIAP: ["diterima", "siap"],
    SELESAI: ["diterima", "siap", "lunasDiserahkan"],
    DITOLAK: ["ditolak"],
  };
  const stages = new Set<SelfOrderWaStage>(byStatus[normalizeStatus(order)]);
  const log = order.wa ?? order.waLog ?? {};
  (Object.keys(log) as SelfOrderWaStage[]).forEach((stage) => stages.add(stage));
  return (["diterima", "ditolak", "siap", "lunasDiserahkan"] as SelfOrderWaStage[]).filter(
    (stage) => stages.has(stage),
  );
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
    type: "qris-accept" | "reject";
  } | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [payChoiceId, setPayChoiceId] = useState<string | null>(null);
  // ID pesanan MENUNGGU_KONFIRMASI yang sudah pernah dinotifikasi —
  // bunyi/toast hanya untuk pesanan baru masuk, tidak berulang tiap
  // polling dan tidak untuk perubahan tahap berikutnya.
  const knownIdsRef = useRef<Set<string> | null>(null);
  const [toast, setToast] = useState<SelfOrder | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  const byStatus = (status: SelfOrderStatus) =>
    orders
      .filter((o) => normalizeStatus(o) === status)
      .sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
  const menunggu = byStatus("MENUNGGU_KONFIRMASI");
  const disiapkan = byStatus("DITERIMA");
  const siap = byStatus("SIAP");
  const selesaiHariIni = orders.filter((o) => {
    const s = normalizeStatus(o);
    return s === "SELESAI" || s === "DITOLAK";
  });
  // Badge nav/sidebar + tombol panel: yang butuh tindakan kasir
  // sekarang = menunggu konfirmasi + siap diambil.
  const badgeCount = menunggu.length + siap.length;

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
      const menungguList = list.filter(
        (o) => normalizeStatus(o) === "MENUNGGU_KONFIRMASI",
      );
      if (knownIdsRef.current === null) {
        // Muat pertama: catat yang sudah ada tanpa notifikasi.
        knownIdsRef.current = new Set(menungguList.map((o) => o.id));
      } else {
        const fresh = menungguList.filter(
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
    body: {
      status: "DITERIMA" | "DITOLAK" | "SIAP" | "SELESAI";
      invoiceId?: string;
      rejectReason?: string;
    },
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

  /** Transisi tanpa checkout: terima (bayar di kasir), tolak, siap, diserahkan (QRIS lunas). */
  async function transition(
    order: SelfOrder,
    status: "DITERIMA" | "DITOLAK" | "SIAP" | "SELESAI",
    rejectReasonText?: string,
  ) {
    setBusyId(order.id);
    setOrderError(order.id, "");
    try {
      const ok = await patchOrder(order, {
        status,
        ...(status === "DITOLAK" && rejectReasonText?.trim()
          ? { rejectReason: rejectReasonText.trim() }
          : {}),
      });
      if (ok) {
        setConfirm(null);
        setRejectReason("");
        setPayChoiceId(null);
        await fetchOrders();
      }
    } catch {
      setOrderError(order.id, "Terjadi kesalahan jaringan.");
    } finally {
      setBusyId(null);
    }
  }

  // Checkout pola PosClient: channel offline, harga satuan item sudah
  // termasuk tambahan variasi (customPrice di keranjang kasir). Bila
  // unitPrice dari API ternyata sudah termasuk variantsExtraPrice, total
  // pesanan dipakai sebagai penentu agar tidak dobel hitung.
  // nextStatus = titik checkout: QRIS di muka -> DITERIMA (sudah lunas,
  // stok/jurnal tercatat saat itu); bayar di kasir -> SELESAI.
  async function checkoutOrder(
    order: SelfOrder,
    method: "Tunai" | "QRIS",
    nextStatus: "DITERIMA" | "SELESAI",
  ) {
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
        // Error server apa adanya (mis. shift belum dibuka); status pesanan tidak berubah.
        setOrderError(order.id, data.error || "Gagal memproses transaksi kasir.");
        return;
      }
      const invoiceId: string | undefined = data.invoice?.id;
      if (!invoiceId) {
        setOrderError(
          order.id,
          "Checkout berhasil tetapi invoiceId tidak ditemukan di respons server. Status pesanan belum diubah.",
        );
        return;
      }
      // Bila PATCH ini gagal, menekan tombol lagi aman: checkout
      // idempoten (clientMutationId sama) lalu PATCH diulang.
      const ok = await patchOrder(order, { status: nextStatus, invoiceId });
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

  async function resendWhatsApp(order: SelfOrder, stage: SelfOrderWaStage) {
    setBusyId(order.id);
    setOrderError(order.id, "");
    try {
      const res = await fetch(`/api/self-order/orders/${order.id}/wa-resend`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage }),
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

  function renderWaStages(order: SelfOrder) {
    const stages = waStagesReached(order);
    if (stages.length === 0) return null;
    const log = order.wa ?? order.waLog ?? {};
    const busy = busyId === order.id;
    return (
      <div className="mt-2 space-y-1">
        {stages.map((stage) => {
          const entry = log[stage];
          return (
            <div key={stage} className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-semibold text-slate-500">{WA_STAGE_LABEL[stage]}:</span>
              {entry?.status === "TERKIRIM" ? (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">
                  Terkirim
                </span>
              ) : entry?.status === "GAGAL" ? (
                <>
                  <span className="rounded-full bg-rose-100 px-2 py-0.5 font-bold text-rose-700">
                    Gagal
                  </span>
                  {entry.error && <span className="text-rose-600">{entry.error}</span>}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void resendWhatsApp(order, stage)}
                    className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2 font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                  >
                    <MessageCircle size={12} />
                    {busy ? "Mengirim…" : "Kirim Ulang"}
                  </button>
                </>
              ) : entry?.status === "MENGIRIM" ? (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-800">
                  Mengirim…
                </span>
              ) : (
                <span className="rounded-full bg-slate-200 px-2 py-0.5 font-bold text-slate-600">
                  Belum terkirim
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  function renderActions(order: SelfOrder) {
    const status = normalizeStatus(order);
    const busy = busyId === order.id;
    const confirming = confirm?.orderId === order.id ? confirm.type : null;
    const sudahLunas = Boolean(order.invoiceId);

    if (confirming === "qris-accept") {
      return (
        <div className="mt-3 rounded-xl bg-violet-50 p-3">
          <p className="text-sm font-semibold text-slate-800">
            Cek mutasi dulu: pastikan pembayaran QRIS {fmtRp(order.total)} dari{" "}
            {order.customerName} sudah masuk. Terima pesanan ini sebagai sudah
            dibayar lunas?
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void checkoutOrder(order, "QRIS", "DITERIMA")}
              className="min-h-11 flex-1 rounded-xl bg-violet-600 px-3 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50"
            >
              {busy ? "Memproses…" : "Ya, Sudah Dibayar & Terima"}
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
      );
    }

    if (confirming === "reject") {
      return (
        <div className="mt-3 rounded-xl bg-rose-50 p-3">
          <p className="text-sm font-semibold text-slate-800">
            Tolak pesanan antrian #{order.queueNo} ({order.customerName})?
          </p>
          <label className="mt-2 block text-xs font-semibold text-slate-600">
            Alasan penolakan (opsional, dikirim ke pelanggan via WhatsApp)
            <input
              type="text"
              value={rejectReason}
              maxLength={300}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Contoh: bahan habis, dapur tutup"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal outline-none focus:border-rose-400"
            />
          </label>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void transition(order, "DITOLAK", rejectReason)}
              className="min-h-11 flex-1 rounded-xl bg-rose-600 px-3 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {busy ? "Memproses…" : "Ya, Ditolak"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirm(null);
                setRejectReason("");
              }}
              className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Kembali
            </button>
          </div>
        </div>
      );
    }

    if (status === "MENUNGGU_KONFIRMASI") {
      return (
        <div className="mt-3 flex gap-2">
          {order.paymentMethod === "QRIS" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirm({ orderId: order.id, type: "qris-accept" })}
              className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-3 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50"
            >
              <QrCode size={16} />
              Sudah Dibayar &amp; Terima
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void transition(order, "DITERIMA")}
              className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <CheckCircle2 size={16} />
              {busy ? "Memproses…" : "Pesanan Diterima"}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setRejectReason("");
              setConfirm({ orderId: order.id, type: "reject" });
            }}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-rose-200 px-3 text-sm font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
          >
            <X size={15} />
            Ditolak
          </button>
        </div>
      );
    }

    if (status === "DITERIMA") {
      return (
        <div className="mt-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => void transition(order, "SIAP")}
            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 text-sm font-bold text-white hover:bg-amber-600 disabled:opacity-50"
          >
            <ShoppingBag size={16} />
            {busy ? "Memproses…" : "Pesanan Siap"}
          </button>
        </div>
      );
    }

    if (status === "SIAP") {
      // Sudah lunas (QRIS di muka, invoiceId ada): tinggal serahkan,
      // tanpa checkout lagi.
      if (sudahLunas) {
        return (
          <div className="mt-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void transition(order, "SELESAI")}
              className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 size={16} />
              {busy ? "Memproses…" : "Diserahkan"}
            </button>
          </div>
        );
      }
      if (payChoiceId === order.id) {
        return (
          <div className="mt-3">
            <p className="mb-2 text-sm font-semibold text-slate-800">
              Terima pembayaran {fmtRp(order.total)} via:
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void checkoutOrder(order, "Tunai", "SELESAI")}
                className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Banknote size={16} />
                {busy ? "Memproses…" : "Tunai"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void checkoutOrder(order, "QRIS", "SELESAI")}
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
        );
      }
      return (
        <div className="mt-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => setPayChoiceId(order.id)}
            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Banknote size={16} />
            Dibayar &amp; Diserahkan
          </button>
        </div>
      );
    }

    return null;
  }

  function renderOrderCard(order: SelfOrder) {
    const status = normalizeStatus(order);
    const orderError = errorById[order.id];
    const sudahLunas = Boolean(order.invoiceId);
    return (
      <article key={order.id} className="rounded-2xl border border-slate-200 p-3 sm:p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-lg bg-blue-600 px-2 py-0.5 text-sm font-extrabold text-white">
                #{order.queueNo}
              </span>
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                Pickup
              </span>
              <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-bold text-blue-800">
                {STATUS_LABEL[status]}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                  order.paymentMethod === "QRIS"
                    ? "bg-violet-100 text-violet-800"
                    : "bg-slate-100 text-slate-700"
                }`}
              >
                {order.paymentMethod === "QRIS"
                  ? sudahLunas
                    ? "QRIS · sudah lunas"
                    : "QRIS di muka · cek mutasi"
                  : sudahLunas
                    ? "Sudah dibayar di kasir"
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
              {new Date(order.createdAt).toLocaleString("id-ID", {
                day: "2-digit",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[11px] text-slate-400">Total</p>
            <p className="text-base font-extrabold text-slate-900">{fmtRp(order.total)}</p>
          </div>
        </div>

        <ul className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-sm text-slate-700">
          {order.items.map((it, idx) => (
            <li key={`${it.productId}-${idx}`}>
              <span className="font-semibold">
                {it.qty}× {it.name}
              </span>
              {it.variantsLabel && (
                <span className="text-slate-500"> [{it.variantsLabel}]</span>
              )}
              {it.note && (
                <span className="block text-xs italic text-slate-500">
                  Catatan: {it.note}
                </span>
              )}
            </li>
          ))}
        </ul>

        {status === "DITOLAK" && order.rejectReason && (
          <p className="mt-2 rounded-lg bg-rose-50 px-2.5 py-2 text-xs text-rose-700">
            Alasan penolakan: {order.rejectReason}
          </p>
        )}

        {renderWaStages(order)}

        {orderError && (
          <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
            {orderError}
          </div>
        )}

        {renderActions(order)}
      </article>
    );
  }

  function renderGroup(title: string, list: SelfOrder[]) {
    if (list.length === 0) return null;
    return (
      <div className="mb-5">
        <p className="mb-2 text-xs font-extrabold uppercase tracking-wide text-slate-400">
          {title} ({list.length})
        </p>
        <div className="space-y-3">{list.map(renderOrderCard)}</div>
      </div>
    );
  }

  const adaPesanan =
    menunggu.length + disiapkan.length + siap.length + selesaiHariIni.length > 0;

  return (
    <SelfOrderContext.Provider
      value={{ waitingCount: badgeCount, flash, openPanel }}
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
                ? "QRIS di muka, menunggu konfirmasi"
                : "Bayar di kasir, menunggu konfirmasi"}{" "}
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
                  {badgeCount > 0 && (
                    <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-extrabold text-white">
                      {badgeCount}
                    </span>
                  )}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Self order pickup: konfirmasi pesanan, tandai siap, lalu
                  dibayar &amp; diserahkan di kasir.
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
              {!adaPesanan ? (
                <div className="px-4 py-12 text-center">
                  <CheckCircle2 className="mx-auto mb-3 text-slate-300" size={30} />
                  <p className="font-semibold text-slate-700">
                    Tidak ada pesanan masuk
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    Pesanan self order baru akan muncul di sini.
                  </p>
                </div>
              ) : (
                <>
                  {renderGroup("Menunggu Konfirmasi", menunggu)}
                  {renderGroup("Disiapkan", disiapkan)}
                  {renderGroup("Siap Diambil", siap)}
                  {renderGroup("Selesai hari ini", selesaiHariIni)}
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </SelfOrderContext.Provider>
  );
}

/**
 * Tombol "Pesanan Masuk (n)"; n = MENUNGGU_KONFIRMASI + SIAP.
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
 * Badge nav (bottom nav mobile + sidebar desktop):
 * MENUNGGU_KONFIRMASI + SIAP. Polling diam 15 detik; bunyi/toast
 * tetap dari SelfOrderProvider agar tidak dobel.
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
            list.filter((o) => {
              const s = normalizeStatus(o);
              return s === "MENUNGGU_KONFIRMASI" || s === "SIAP";
            }).length,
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
      aria-label={`${count} pesanan perlu tindakan`}
      className={`flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-extrabold text-white ${className}`}
    >
      {count}
    </span>
  );
}
