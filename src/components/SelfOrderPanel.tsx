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
//   GET   /api/self-order/badge             -> { count } (badge nav, COUNT ringan)
//   PATCH /api/self-order/orders/{id}       -> { status, invoiceId?, rejectReason? }
//   POST  /api/self-order/orders/{id}/wa-resend -> { stage }
// Tampilan gaya merchant (GoFood/ShopeeFood): tab atas "Dalam
// Proses" (menunggu konfirmasi + disiapkan + siap diambil, badge
// jumlah; kelompok tahap sebagai subjudul, kartu lengkap + tombol
// aksi), "Selesai", "Batal" (kartu ringkas nama/tanggal/n menu/
// total) — tanpa tab Terjadwal, pickup langsung tanpa jadwal.
// Klik kartu membuka detail penuh (bisa dibuka kembali termasuk
// Selesai/Ditolak), cetak struk thermal
// 58/80mm dari kartu & detail. Jam transisi tahap persis TIDAK
// tersimpan di server; riwayat memakai createdAt + timestamp
// percobaan WA per tahap (wa[stage].at) apa adanya.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  Banknote,
  BellRing,
  CheckCircle2,
  ChevronRight,
  Clock,
  MessageCircle,
  NotebookPen,
  Phone,
  Printer,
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

export type SelfOrderWaStage = "terkirim" | "diterima" | "ditolak" | "siap" | "lunasDiserahkan";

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
  /** Catatan global pelanggan untuk resto (opsional). */
  customerNote?: string | null;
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
  /** Terakhir diubah (transisi status / percobaan WA), bila dikirim API. */
  updatedAt?: string | null;
}

/** Kop struk dari data company (pengaturan perusahaan). */
export interface SelfOrderReceiptStore {
  name: string;
  address?: string | null;
  phone?: string | null;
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
  terkirim: "WA Terkirim",
  diterima: "WA Diterima",
  ditolak: "WA Ditolak",
  siap: "WA Siap",
  lunasDiserahkan: "WA Lunas & Diserahkan",
};

/** Badge status berwarna per tahap, gaya aplikasi merchant. */
const STATUS_BADGE: Record<SelfOrderStatus, string> = {
  MENUNGGU_KONFIRMASI: "bg-rose-600 text-white",
  DITERIMA: "bg-blue-600 text-white",
  SIAP: "bg-emerald-600 text-white",
  SELESAI: "bg-slate-200 text-slate-600",
  DITOLAK: "bg-rose-100 text-rose-700",
};

/** Aksen garis kiri kartu per tahap. */
const STATUS_ACCENT: Record<SelfOrderStatus, string> = {
  MENUNGGU_KONFIRMASI: "border-l-rose-500",
  DITERIMA: "border-l-blue-500",
  SIAP: "border-l-emerald-500",
  SELESAI: "border-l-slate-300",
  DITOLAK: "border-l-rose-300",
};

const STATUS_DOT: Record<SelfOrderStatus, string> = {
  MENUNGGU_KONFIRMASI: "bg-rose-500",
  DITERIMA: "bg-blue-500",
  SIAP: "bg-emerald-500",
  SELESAI: "bg-slate-400",
  DITOLAK: "bg-rose-400",
};

function fmtDateTime(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtClock(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}

/** "baru saja" / "5 mnt lalu" / "1 j 20 mnt lalu" / "2 hari lalu". */
function relativeTime(iso: string, nowMs: number): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const diffMin = Math.floor((nowMs - t) / 60000);
  if (diffMin < 1) return "baru saja";
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) {
    const rest = diffMin % 60;
    return rest > 0 ? `${hours} j ${rest} mnt lalu` : `${hours} j lalu`;
  }
  return `${Math.floor(hours / 24)} hari lalu`;
}

function minutesSince(iso: string, nowMs: number): number {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : Math.max(0, Math.floor((nowMs - t) / 60000));
}

/**
 * Harga satuan efektif item. Sama seperti penentu di checkoutOrder:
 * unitPrice dari API bisa sudah/belum termasuk variantsExtraPrice,
 * total pesanan yang menentukan agar tidak dobel hitung.
 */
function itemEffectiveUnit(order: SelfOrder, item: SelfOrderItem): number {
  const sumWith = (withExtra: boolean) =>
    order.items.reduce(
      (sum, it) =>
        sum +
        Math.max(
          0,
          it.unitPrice + (withExtra ? it.variantsExtraPrice || 0 : 0) - (it.discountRp || 0),
        ) *
          it.qty,
      0,
    );
  const withExtra =
    Math.abs(sumWith(true) - order.total) <= Math.abs(sumWith(false) - order.total);
  return Math.max(
    0,
    item.unitPrice + (withExtra ? item.variantsExtraPrice || 0 : 0) - (item.discountRp || 0),
  );
}

const RECEIPT_WIDTH_KEY = "kasku-self-order-receipt-width";
const RECEIPT_WIDTH_EVENT = "kasku-self-order-receipt-width-change";

function subscribeReceiptWidth(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(RECEIPT_WIDTH_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(RECEIPT_WIDTH_EVENT, onChange);
  };
}

function receiptWidthSnapshot(): 58 | 80 {
  try {
    return window.localStorage.getItem(RECEIPT_WIDTH_KEY) === "58" ? 58 : 80;
  } catch {
    return 80;
  }
}

/** Tahap WA yang sudah seharusnya terkirim untuk status ini. */
function waStagesReached(order: SelfOrder): SelfOrderWaStage[] {
  const byStatus: Record<SelfOrderStatus, SelfOrderWaStage[]> = {
    MENUNGGU_KONFIRMASI: ["terkirim"],
    DITERIMA: ["terkirim", "diterima"],
    SIAP: ["terkirim", "diterima", "siap"],
    SELESAI: ["terkirim", "diterima", "siap", "lunasDiserahkan"],
    DITOLAK: ["terkirim", "ditolak"],
  };
  const stages = new Set<SelfOrderWaStage>(byStatus[normalizeStatus(order)]);
  const log = order.wa ?? order.waLog ?? {};
  (Object.keys(log) as SelfOrderWaStage[]).forEach((stage) => stages.add(stage));
  return (["terkirim", "diterima", "ditolak", "siap", "lunasDiserahkan"] as SelfOrderWaStage[]).filter(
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
  receiptStore,
}: {
  children: ReactNode;
  /** true: panel tampil sebagai isi halaman /pesanan-masuk, bukan modal. */
  pageMode?: boolean;
  /** Akun kas untuk Tunai: akun shift aktif, fallback pilihan kas owner. */
  tunaiCashAccountId?: string;
  /** Akun hasil pemetaan pembayaran QRIS (channelSettings.paymentAccountMappings.QRIS). */
  qrisCashAccountId?: string;
  isOwner: boolean;
  /** Kop struk (nama/alamat/telepon company). Bila kosong, diambil
   *  sekali dari /api/auth/session saat panel dibuka (panel Kasir). */
  receiptStore?: SelfOrderReceiptStore | null;
}) {
  const [orders, setOrders] = useState<SelfOrder[]>([]);
  // Tab atas gaya GoFood Merchant: Dalam Proses / Selesai / Batal.
  const [activeTab, setActiveTab] = useState<"proses" | "selesai" | "batal">(
    "proses",
  );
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
  // Badge nav jangan fetch sendiri sebelum daftar pesanan provider ini
  // terbit (publishSelfOrderBadgeCount): tandai badge baru saja
  // di-fetch saat provider mount, jadi subscribe badge yang menyusul
  // (bottom nav sesudah sesi termuat) kena jeda 2 detik dan menerima
  // hitungan dari fetchOrders di bawah, bukan fetch badge terpisah.
  useState(() => {
    noteSelfOrderProviderMounted();
    return true;
  });
  // Detail pesanan: id yang dibuka + snapshot terakhir, supaya detail
  // tetap tampil (data segar dari polling bila masih ada di daftar)
  // termasuk untuk Selesai hari ini / Ditolak.
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailSnapshot, setDetailSnapshot] = useState<SelfOrder | null>(null);
  // Cetak struk thermal: pesanan yang dicetak + lebar kertas pilihan.
  const [printOrder, setPrintOrder] = useState<SelfOrder | null>(null);
  const receiptWidth = useSyncExternalStore(
    subscribeReceiptWidth,
    receiptWidthSnapshot,
    () => 80 as const,
  );
  const [fetchedStore, setFetchedStore] = useState<SelfOrderReceiptStore | null>(null);
  const storeFetchTriedRef = useRef(false);
  // Jam "x mnt lalu" diperbarui berkala tanpa memuat ulang pesanan.
  const [nowMs, setNowMs] = useState(() => Date.now());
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
  // Selesai/Batal hari ini dari API (terbaru dulu), dipisah per tab.
  const selesaiList = orders.filter((o) => normalizeStatus(o) === "SELESAI");
  const batalList = orders.filter((o) => normalizeStatus(o) === "DITOLAK");
  const dalamProsesCount = menunggu.length + disiapkan.length + siap.length;
  // Badge nav/sidebar + tombol panel: yang butuh tindakan kasir
  // sekarang = menunggu konfirmasi + siap diambil.
  const badgeCount = menunggu.length + siap.length;

  // Dedupe hemat D1: mount + panelOpen (pageMode) + visibilitychange
  // beruntun tidak boleh menarik daftar penuh berkali-kali. Request
  // bersamaan berbagi satu promise; fetch ulang <2 detik setelah
  // fetch terakhir selesai diabaikan kecuali force (sesudah aksi
  // kasir; refresh manual tetap menghormati jeda 2 detik ini).
  const fetchInFlightRef = useRef<Promise<void> | null>(null);
  const lastFetchAtRef = useRef(0);

  const fetchOrders = useCallback((force = false): Promise<void> => {
    if (fetchInFlightRef.current) return fetchInFlightRef.current;
    if (!force && Date.now() - lastFetchAtRef.current < 2000) {
      return Promise.resolve();
    }
    const run = (async () => {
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
      // Samakan badge nav dari daftar yang sudah terambil ini,
      // tanpa fetch badge terpisah.
      publishSelfOrderBadgeCount(
        list.filter((o) => {
          const s = normalizeStatus(o);
          return s === "MENUNGGU_KONFIRMASI" || s === "SIAP";
        }).length,
      );
    } catch {
      setLoadError("Terjadi kesalahan jaringan saat memuat pesanan masuk.");
    } finally {
      setLoading(false);
      lastFetchAtRef.current = Date.now();
    }
    })();
    fetchInFlightRef.current = run;
    void run.finally(() => {
      if (fetchInFlightRef.current === run) fetchInFlightRef.current = null;
    });
    return run;
  }, []);

  // TANPA polling (keputusan user 2026-12-19, hemat D1; push FCM
  // jalur utama di APK). Muat saat halaman dibuka, panel dibuka,
  // tab kembali fokus (visibilitychange sekali), dan tombol
  // refresh manual. Toast+bunyi hanya dari pesanan baru yang
  // terlihat pada muatan-muatan itu.
  useEffect(() => {
    void fetchOrders();
    const onVisible = () => {
      // Throttle 30 detik khusus jalur visibilitychange: tab yang
      // bolak-balik fokus (pindah aplikasi kasir) tidak menarik
      // daftar penuh tiap kali. Mount/panel dibuka/tombol refresh
      // manual tetap memakai dedupe 2 detik seperti sebelumnya.
      if (
        document.visibilityState === "visible" &&
        Date.now() - lastFetchAtRef.current >= 30000
      ) {
        void fetchOrders();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [fetchOrders]);

  useEffect(() => {
    if (panelOpen) void fetchOrders();
  }, [panelOpen, fetchOrders]);

  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(tick);
  }, []);

  // Struk hanya dirender selama proses cetak; bersihkan sesudahnya
  // supaya window.print() lain (mis. struk kasir POS) tidak ikut
  // mencetak struk pesanan ini.
  useEffect(() => {
    if (!printOrder) return;
    const clear = () => setPrintOrder(null);
    window.addEventListener("afterprint", clear);
    return () => window.removeEventListener("afterprint", clear);
  }, [printOrder]);

  // Kop struk untuk panel Kasir (tanpa prop receiptStore): ambil
  // company sesi sekali saat panel pertama dibuka.
  useEffect(() => {
    if (!panelOpen || receiptStore || fetchedStore || storeFetchTriedRef.current) return;
    storeFetchTriedRef.current = true;
    (async () => {
      try {
        const res = await fetch("/api/auth/session", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        const company = data.company;
        if (company && typeof company.name === "string" && company.name) {
          setFetchedStore({
            name: company.name,
            address: typeof company.address === "string" ? company.address : null,
            phone: typeof company.phone === "string" ? company.phone : null,
          });
        }
      } catch {
        // Kop struk fallback nama generik; cetak tetap jalan.
      }
    })();
  }, [panelOpen, receiptStore, fetchedStore]);

  // Esc menutup detail pesanan.
  useEffect(() => {
    if (!detailId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDetailId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detailId]);

  const openPanel = useCallback(() => {
    setPanelOpen(true);
    setFlash(false);
    void fetchOrders();
  }, [fetchOrders]);

  function openDetail(order: SelfOrder) {
    setDetailId(order.id);
    setDetailSnapshot(order);
  }

  const detailOrder = detailId
    ? (orders.find((o) => o.id === detailId) ?? detailSnapshot)
    : null;

  function chooseReceiptWidth(width: 58 | 80) {
    try {
      window.localStorage.setItem(RECEIPT_WIDTH_KEY, String(width));
    } catch {
      // localStorage tidak tersedia: pilihan tidak tersimpan.
    }
    window.dispatchEvent(new Event(RECEIPT_WIDTH_EVENT));
  }

  function printReceipt(order: SelfOrder) {
    setPrintOrder(order);
    // Tunggu struk ter-render di portal print, baru buka dialog cetak.
    window.setTimeout(() => window.print(), 80);
  }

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
        await fetchOrders(true);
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
        await fetchOrders(true);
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
      await fetchOrders(true);
    } catch {
      setOrderError(order.id, "Terjadi kesalahan jaringan.");
    } finally {
      setBusyId(null);
    }
  }

  /**
   * Status WhatsApp per tahap. Kirim ulang manual hanya untuk tahap
   * GAGAL / belum pernah terkirim (kontrak server: tahap TERKIRIM
   * tidak dikirim lagi). detailed=true (di detail pesanan) juga
   * menampilkan jam percobaan terakhir + tombol kirim untuk tahap
   * yang belum terkirim.
   */
  function renderWaStages(order: SelfOrder, detailed = false) {
    const stages = waStagesReached(order);
    if (stages.length === 0) {
      return detailed ? (
        <p className="text-xs text-slate-500">
          WhatsApp dikirim setelah pesanan diterima/ditolak.
        </p>
      ) : null;
    }
    const log = order.wa ?? order.waLog ?? {};
    const busy = busyId === order.id;
    const resendButton = (stage: SelfOrderWaStage, label: string) => (
      <button
        type="button"
        disabled={busy}
        onClick={(event) => {
          event.stopPropagation();
          void resendWhatsApp(order, stage);
        }}
        className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2 font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
      >
        <MessageCircle size={12} />
        {busy ? "Mengirim…" : label}
      </button>
    );
    return (
      <div className={detailed ? "space-y-1.5" : "mt-2 space-y-1"}>
        {stages.map((stage) => {
          const entry = log[stage];
          return (
            <div
              key={stage}
              className={`flex flex-wrap items-center gap-1.5 ${detailed ? "text-xs" : "text-[11px]"}`}
            >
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
                  {resendButton(stage, "Kirim Ulang")}
                </>
              ) : entry?.status === "MENGIRIM" ? (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-800">
                  Mengirim…
                </span>
              ) : (
                <>
                  <span className="rounded-full bg-slate-200 px-2 py-0.5 font-bold text-slate-600">
                    Belum terkirim
                  </span>
                  {detailed && resendButton(stage, "Kirim WA")}
                </>
              )}
              {detailed && entry?.at && (
                <span className="text-slate-400">{fmtDateTime(entry.at)}</span>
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

  function paymentBadges(order: SelfOrder) {
    const sudahLunas = Boolean(order.invoiceId);
    return (
      <>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
            order.paymentMethod === "QRIS"
              ? "bg-violet-100 text-violet-800"
              : "bg-slate-100 text-slate-700"
          }`}
        >
          {order.paymentMethod === "QRIS" ? <QrCode size={11} /> : <Banknote size={11} />}
          {order.paymentMethod === "QRIS" ? "QRIS" : "Bayar di Kasir"}
        </span>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${
            sudahLunas
              ? "bg-emerald-100 text-emerald-800"
              : "bg-amber-100 text-amber-800"
          }`}
        >
          {sudahLunas
            ? "LUNAS"
            : order.paymentMethod === "QRIS"
              ? "BELUM BAYAR · cek mutasi"
              : "BELUM BAYAR"}
        </span>
      </>
    );
  }

  function renderWidthSelector() {
    return (
      <div
        className="inline-flex overflow-hidden rounded-lg border border-slate-300 text-[11px] font-bold"
        role="group"
        aria-label="Lebar kertas struk"
      >
        {([58, 80] as const).map((width) => (
          <button
            key={width}
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              chooseReceiptWidth(width);
            }}
            aria-pressed={receiptWidth === width}
            className={`min-h-8 px-2.5 ${
              receiptWidth === width
                ? "bg-blue-600 text-white"
                : "bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {width}mm
          </button>
        ))}
      </div>
    );
  }

  function renderPrintButton(order: SelfOrder, className = "") {
    return (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          printReceipt(order);
        }}
        className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 ${className}`}
        aria-label={`Cetak struk antrian ${order.queueNo}`}
      >
        <Printer size={14} />
        Cetak Struk
      </button>
    );
  }

  /** Kotak mencolok catatan global pelanggan (kartu + detail). */
  function renderCustomerNoteBox(order: SelfOrder) {
    const note = order.customerNote?.trim();
    if (!note) return null;
    return (
      <div className="mt-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5">
        <p className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-amber-800">
          <NotebookPen size={13} />
          Catatan pelanggan
        </p>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm font-semibold text-amber-950">
          {note}
        </p>
      </div>
    );
  }

  function renderOrderCard(order: SelfOrder) {
    const status = normalizeStatus(order);
    const orderError = errorById[order.id];
    const totalQty = order.items.reduce((sum, it) => sum + it.qty, 0);
    const waitingMin = minutesSince(order.createdAt, nowMs);
    const urgent = status === "MENUNGGU_KONFIRMASI" && waitingMin >= 10;
    return (
      <article
        key={order.id}
        onClick={() => openDetail(order)}
        className={`cursor-pointer rounded-2xl border border-slate-200 border-l-4 bg-white p-3 shadow-sm transition hover:border-slate-300 hover:shadow sm:p-4 ${STATUS_ACCENT[status]}`}
        aria-label={`Detail pesanan antrian ${order.queueNo}, ${order.customerName}`}
      >
        <div className="flex items-start gap-3">
          <div className="shrink-0 text-center">
            <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-400">
              Antrian
            </p>
            <p className="text-3xl font-black leading-none text-slate-900">
              #{order.queueNo}
            </p>
            <span className="mt-1.5 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
              Pickup
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${STATUS_BADGE[status]}`}
              >
                {STATUS_LABEL[status]}
              </span>
              {paymentBadges(order)}
            </div>
            <p className="mt-1.5 truncate text-[15px] font-extrabold text-slate-900">
              {order.customerName}
            </p>
            {order.customerPhone && (
              <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                <a
                  href={`tel:${order.customerPhone}`}
                  onClick={(event) => event.stopPropagation()}
                  className="inline-flex items-center gap-1 font-semibold text-blue-700"
                >
                  <Phone size={12} />
                  {order.customerPhone}
                </a>
                <a
                  href={`https://wa.me/${waNumber(order.customerPhone)}`}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(event) => event.stopPropagation()}
                  className="inline-flex items-center gap-1 font-semibold text-emerald-700"
                >
                  <MessageCircle size={12} />
                  WhatsApp
                </a>
              </p>
            )}
            <p
              className={`mt-0.5 inline-flex items-center gap-1 text-[11px] ${
                urgent ? "font-extrabold text-rose-600" : "text-slate-400"
              }`}
            >
              <Clock size={11} />
              Masuk {fmtClock(order.createdAt)} · {relativeTime(order.createdAt, nowMs)}
              {urgent ? " · segera konfirmasi" : ""}
            </p>
          </div>

          <div className="shrink-0 text-right">
            <p className="text-[11px] text-slate-400">Total · {totalQty} item</p>
            <p className="text-lg font-black leading-tight text-slate-900">
              {fmtRp(order.total)}
            </p>
            <p className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-bold text-blue-700">
              Detail <ChevronRight size={12} />
            </p>
          </div>
        </div>

        <ul className="mt-2.5 space-y-1 border-t border-dashed border-slate-200 pt-2.5 text-sm text-slate-700">
          {order.items.map((it, idx) => (
            <li key={`${it.productId}-${idx}`} className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1">
                <span className="font-bold text-slate-900">{it.qty}×</span>{" "}
                <span className="font-semibold">{it.name}</span>
                {it.variantsLabel && (
                  <span className="text-slate-500"> · {it.variantsLabel}</span>
                )}
                {it.note && (
                  <span className="block text-xs italic text-slate-500">
                    Catatan: {it.note}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-xs font-semibold text-slate-500">
                {fmtRp(itemEffectiveUnit(order, it) * it.qty)}
              </span>
            </li>
          ))}
        </ul>

        {renderCustomerNoteBox(order)}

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

        {/* Aksi tahap + cetak: klik di sini tidak membuka detail. */}
        <div onClick={(event) => event.stopPropagation()}>
          {renderActions(order)}
          <div className="mt-2 flex justify-end">{renderPrintButton(order)}</div>
        </div>
      </article>
    );
  }

  /** Kartu ringkas tab Selesai/Batal gaya GoFood Merchant. */
  function renderCompactCard(order: SelfOrder) {
    const status = normalizeStatus(order);
    return (
      <article
        key={order.id}
        onClick={() => openDetail(order)}
        className="cursor-pointer rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-slate-300 hover:shadow"
        aria-label={`Detail pesanan antrian ${order.queueNo}, ${order.customerName}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-lg font-extrabold leading-tight text-slate-900">
              {order.customerName}
            </p>
            <p className="mt-0.5 text-sm text-slate-500">
              {fmtDateTime(order.createdAt)} · Antrian #{order.queueNo}
            </p>
            <p className="mt-2 inline-flex items-center gap-0.5 text-sm font-semibold text-slate-700">
              {order.items.length} menu
              <ChevronRight size={15} className="text-slate-400" />
            </p>
          </div>
          <div className="shrink-0 text-right">
            <span
              className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${STATUS_BADGE[status]}`}
            >
              {STATUS_LABEL[status]}
            </span>
            <p className="mt-1.5 text-base font-extrabold text-slate-900">
              {fmtRp(order.total)}
            </p>
          </div>
        </div>
        {status === "DITOLAK" && order.rejectReason && (
          <p className="mt-2 rounded-lg bg-rose-50 px-2.5 py-2 text-xs text-rose-700">
            Alasan penolakan: {order.rejectReason}
          </p>
        )}
      </article>
    );
  }

  function renderGroup(
    title: string,
    list: SelfOrder[],
    status: SelfOrderStatus,
  ) {
    if (list.length === 0) return null;
    return (
      <div className="mb-5">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-slate-500">
          <span className={`h-2 w-2 rounded-full ${STATUS_DOT[status]}`} />
          {title}
          <span className="rounded-full bg-slate-200 px-1.5 py-px text-[10px] font-extrabold text-slate-600">
            {list.length}
          </span>
        </p>
        <div className="space-y-3">{list.map(renderOrderCard)}</div>
      </div>
    );
  }

  /** Riwayat tahap dari timestamp yang benar-benar tersimpan. */
  function renderTimeline(order: SelfOrder) {
    const status = normalizeStatus(order);
    const log = order.wa ?? order.waLog ?? {};
    const reached: Record<SelfOrderStatus, number> = {
      MENUNGGU_KONFIRMASI: 0,
      DITERIMA: 1,
      SIAP: 2,
      SELESAI: 3,
      DITOLAK: 1,
    };
    const step = reached[status];
    const entries: Array<{
      label: string;
      at?: string | null;
      note?: string;
      done: boolean;
      danger?: boolean;
    }> = [
      { label: "Pesanan masuk", at: order.createdAt, done: true },
    ];
    if (status === "DITOLAK") {
      entries.push({
        label: "Ditolak",
        at: log.ditolak?.at,
        note: log.ditolak?.at ? "jam percobaan WA ditolak" : undefined,
        done: true,
        danger: true,
      });
    } else {
      entries.push(
        {
          label: "Diterima · disiapkan",
          at: log.diterima?.at,
          note: log.diterima?.at ? "jam percobaan WA diterima" : undefined,
          done: step >= 1,
        },
        {
          label: "Siap diambil",
          at: log.siap?.at,
          note: log.siap?.at ? "jam percobaan WA siap" : undefined,
          done: step >= 2,
        },
        {
          label: "Dibayar & diserahkan",
          at: log.lunasDiserahkan?.at,
          note: log.lunasDiserahkan?.at
            ? "jam percobaan WA lunas & diserahkan"
            : undefined,
          done: step >= 3,
        },
      );
    }
    return (
      <div>
        <ol className="space-y-0">
          {entries.map((entry, idx) => (
            <li key={entry.label} className="relative flex gap-3 pb-3 last:pb-0">
              {idx < entries.length - 1 && (
                <span
                  className={`absolute left-[5px] top-3 h-full w-px ${
                    entry.done ? "bg-slate-300" : "bg-slate-200"
                  }`}
                />
              )}
              <span
                className={`relative z-10 mt-1 h-[11px] w-[11px] shrink-0 rounded-full border-2 border-white ${
                  entry.danger
                    ? "bg-rose-500"
                    : entry.done
                      ? "bg-emerald-500"
                      : "bg-slate-300"
                }`}
              />
              <div className="min-w-0 flex-1">
                <p
                  className={`text-sm font-bold ${
                    entry.done ? "text-slate-900" : "text-slate-400"
                  }`}
                >
                  {entry.label}
                </p>
                <p className="text-xs text-slate-500">
                  {entry.done
                    ? entry.at
                      ? `${fmtDateTime(entry.at)}${entry.note ? ` · ${entry.note}` : ""}`
                      : "Jam tidak tercatat"
                    : "Belum"}
                </p>
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
          Jam transisi tahap persis tidak tersimpan di server; jam di atas
          memakai waktu pesanan masuk dan catatan kirim WhatsApp per tahap.
          {order.updatedAt
            ? ` Terakhir diperbarui ${fmtDateTime(order.updatedAt)}.`
            : ""}
        </p>
      </div>
    );
  }

  function renderDetail(order: SelfOrder) {
    const status = normalizeStatus(order);
    const orderError = errorById[order.id];
    const totalQty = order.items.reduce((sum, it) => sum + it.qty, 0);
    return (
      <div
        className="print:hidden fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/50 sm:items-center sm:p-4"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) setDetailId(null);
        }}
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-label={`Detail pesanan antrian ${order.queueNo}`}
          className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-w-lg sm:rounded-3xl"
        >
          <header className="flex items-start gap-3 border-b border-slate-200 p-4">
            <div className="shrink-0 text-center">
              <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-400">
                Antrian
              </p>
              <p className="text-4xl font-black leading-none text-slate-900">
                #{order.queueNo}
              </p>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${STATUS_BADGE[status]}`}
                >
                  {STATUS_LABEL[status]}
                </span>
                {paymentBadges(order)}
              </div>
              <p className="mt-1.5 truncate text-base font-extrabold text-slate-900">
                {order.customerName}
              </p>
              <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-slate-500">
                <Clock size={12} />
                Masuk {fmtDateTime(order.createdAt)} ·{" "}
                {relativeTime(order.createdAt, nowMs)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDetailId(null)}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
              aria-label="Tutup detail pesanan"
            >
              <X size={19} />
            </button>
          </header>

          <div className="overflow-y-auto p-4">
            {order.customerPhone && (
              <div className="mb-4 grid grid-cols-2 gap-2">
                <a
                  href={`tel:${order.customerPhone}`}
                  className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 text-sm font-bold text-blue-700"
                >
                  <Phone size={15} />
                  {order.customerPhone}
                </a>
                <a
                  href={`https://wa.me/${waNumber(order.customerPhone)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-sm font-bold text-emerald-700"
                >
                  <MessageCircle size={15} />
                  WhatsApp
                </a>
              </div>
            )}

            <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wide text-slate-400">
              Item Pesanan · {totalQty} item
            </h3>
            <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 px-3">
              {order.items.map((it, idx) => {
                const unit = itemEffectiveUnit(order, it);
                return (
                  <li key={`${it.productId}-${idx}`} className="py-2.5">
                    <div className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 text-sm">
                        <span className="font-extrabold text-slate-900">{it.qty}×</span>{" "}
                        <span className="font-semibold text-slate-800">{it.name}</span>
                      </span>
                      <span className="shrink-0 text-sm font-bold text-slate-900">
                        {fmtRp(unit * it.qty)}
                      </span>
                    </div>
                    {it.variantsLabel && (
                      <p className="mt-0.5 text-xs text-slate-500">
                        Variasi: {it.variantsLabel}
                        {it.variantsExtraPrice
                          ? ` (+${fmtRp(it.variantsExtraPrice)}/pcs)`
                          : ""}
                      </p>
                    )}
                    {it.note && (
                      <p className="mt-0.5 text-xs italic text-slate-500">
                        Catatan: {it.note}
                      </p>
                    )}
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {it.qty} × {fmtRp(unit)}
                      {it.discountRp ? ` · termasuk diskon ${fmtRp(it.discountRp)}/pcs` : ""}
                    </p>
                  </li>
                );
              })}
            </ul>

            {renderCustomerNoteBox(order)}

            <div className="mt-3 space-y-1 rounded-2xl bg-slate-50 p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Metode bayar</span>
                <span className="font-bold text-slate-800">
                  {order.paymentMethod === "QRIS" ? "QRIS" : "Bayar di Kasir"}
                  {order.invoiceId ? " · LUNAS" : " · BELUM BAYAR"}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-200 pt-2">
                <span className="font-bold text-slate-700">Total</span>
                <span className="text-xl font-black text-slate-900">
                  {fmtRp(order.total)}
                </span>
              </div>
            </div>

            {status === "DITOLAK" && (
              <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
                Pesanan ditolak
                {order.rejectReason ? `: ${order.rejectReason}` : " (tanpa alasan)"}
              </p>
            )}

            <h3 className="mb-2 mt-5 text-xs font-extrabold uppercase tracking-wide text-slate-400">
              Riwayat Tahap
            </h3>
            {renderTimeline(order)}

            <h3 className="mb-2 mt-5 text-xs font-extrabold uppercase tracking-wide text-slate-400">
              WhatsApp Pelanggan
            </h3>
            {renderWaStages(order, true)}

            {orderError && (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
                {orderError}
              </div>
            )}
          </div>

          <footer className="border-t border-slate-200 p-4 pt-2">
            {renderActions(order)}
            <div className="mt-2 flex items-center justify-between gap-2">
              {renderWidthSelector()}
              {renderPrintButton(order, "min-h-10 flex-1 text-sm")}
            </div>
          </footer>
        </section>
      </div>
    );
  }

  /** Struk thermal: dirender di portal body, hanya tampil saat print. */
  function renderReceipt(order: SelfOrder) {
    const status = normalizeStatus(order);
    const store = receiptStore ?? fetchedStore;
    const sudahLunas = Boolean(order.invoiceId);
    const dashed = "border-t border-dashed border-black";
    return (
      <div
        id="self-order-print-root"
        className="hidden"
        aria-hidden="true"
      >
        <style>{`@media print {
          @page { margin: 0; }
          body > *:not(#self-order-print-root) { display: none !important; }
          #self-order-print-root { display: block !important; }
        }`}</style>
        <div
          style={{
            width: `${receiptWidth}mm`,
            padding: receiptWidth === 58 ? "3mm 2.5mm" : "4mm 3mm",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            fontSize: receiptWidth === 58 ? "11px" : "12px",
            lineHeight: 1.45,
            color: "#000",
            background: "#fff",
          }}
        >
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: "15px", fontWeight: 800 }}>
              {store?.name || "KASKU"}
            </div>
            {store?.address && <div>{store.address}</div>}
            {store?.phone && <div>Telp: {store.phone}</div>}
            <div style={{ fontWeight: 700, letterSpacing: "1px" }}>
              SELF ORDER · PICKUP
            </div>
          </div>

          <div className={dashed} style={{ margin: "6px 0" }} />
          <div style={{ textAlign: "center" }}>
            <div>ANTRIAN</div>
            <div style={{ fontSize: "34px", fontWeight: 900, lineHeight: 1.1 }}>
              #{order.queueNo}
            </div>
            <div style={{ fontWeight: 700 }}>{STATUS_LABEL[status]}</div>
          </div>
          <div className={dashed} style={{ margin: "6px 0" }} />

          <div>Nama&nbsp;&nbsp;: {order.customerName}</div>
          {order.customerPhone && <div>Telp&nbsp;&nbsp;: {order.customerPhone}</div>}
          <div>Masuk : {fmtDateTime(order.createdAt)}</div>
          <div className={dashed} style={{ margin: "6px 0" }} />

          {order.items.map((it, idx) => {
            const unit = itemEffectiveUnit(order, it);
            return (
              <div key={`${it.productId}-${idx}`} style={{ marginBottom: "4px" }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: "8px",
                  }}
                >
                  <span style={{ fontWeight: 700 }}>
                    {it.qty}x {it.name}
                  </span>
                  <span>{fmtRp(unit * it.qty)}</span>
                </div>
                {it.variantsLabel && <div>&nbsp;&nbsp;{it.variantsLabel}</div>}
                {it.note && <div>&nbsp;&nbsp;Catatan: {it.note}</div>}
                <div>&nbsp;&nbsp;{it.qty} x {fmtRp(unit)}</div>
              </div>
            );
          })}

          {order.customerNote?.trim() && (
            <>
              <div className={dashed} style={{ margin: "6px 0" }} />
              <div style={{ fontWeight: 900, letterSpacing: "0.5px" }}>
                CATATAN PELANGGAN
              </div>
              <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                {order.customerNote.trim()}
              </div>
            </>
          )}

          <div className={dashed} style={{ margin: "6px 0" }} />
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: "15px",
              fontWeight: 900,
            }}
          >
            <span>TOTAL</span>
            <span>{fmtRp(order.total)}</span>
          </div>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontWeight: 700,
            }}
          >
            <span>{order.paymentMethod === "QRIS" ? "QRIS" : "BAYAR DI KASIR"}</span>
            <span>{sudahLunas ? "LUNAS" : "BELUM BAYAR"}</span>
          </div>
          {status === "DITOLAK" && order.rejectReason && (
            <div>Alasan tolak: {order.rejectReason}</div>
          )}
          <div className={dashed} style={{ margin: "6px 0" }} />
          <div style={{ textAlign: "center" }}>
            Terima kasih
            <br />
            Tunjukkan nomor antrian saat mengambil pesanan
          </div>
        </div>
      </div>
    );
  }

  const adaPesanan =
    dalamProsesCount + selesaiList.length + batalList.length > 0;

  const panelTabs = [
    { key: "proses", label: "Dalam Proses", badge: dalamProsesCount },
    { key: "selesai", label: "Selesai", badge: 0 },
    { key: "batal", label: "Batal", badge: 0 },
  ] as const;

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
                  dibayar &amp; diserahkan di kasir. Ketuk kartu untuk detail.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="hidden text-[11px] font-semibold text-slate-400 sm:inline">
                  Struk
                </span>
                {renderWidthSelector()}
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

            <nav
              aria-label="Tab pesanan masuk"
              className="flex border-b border-slate-200 px-3 sm:px-5"
            >
              {panelTabs.map((tab) => {
                const active = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setActiveTab(tab.key)}
                    className={`-mb-px flex flex-1 items-center justify-center gap-1.5 border-b-[3px] px-2 py-3 text-[15px] sm:text-base ${
                      active
                        ? "border-[#1d4ed8] font-extrabold text-slate-900"
                        : "border-transparent font-semibold text-slate-400 hover:text-slate-600"
                    }`}
                  >
                    {tab.label}
                    {tab.badge > 0 && (
                      <span className="rounded-full bg-[#1d4ed8] px-1.5 py-px text-[11px] font-extrabold text-white">
                        {tab.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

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
              ) : activeTab === "proses" ? (
                dalamProsesCount === 0 ? (
                  <div className="px-4 py-12 text-center">
                    <CheckCircle2 className="mx-auto mb-3 text-slate-300" size={30} />
                    <p className="font-semibold text-slate-700">
                      Tidak ada pesanan dalam proses
                    </p>
                    <p className="mt-1 text-sm text-slate-500">
                      Pesanan self order baru akan muncul di sini.
                    </p>
                  </div>
                ) : (
                  <>
                    {renderGroup("Menunggu Konfirmasi", menunggu, "MENUNGGU_KONFIRMASI")}
                    {renderGroup("Disiapkan", disiapkan, "DITERIMA")}
                    {renderGroup("Siap Diambil", siap, "SIAP")}
                  </>
                )
              ) : (
                (() => {
                  const list = activeTab === "selesai" ? selesaiList : batalList;
                  if (list.length === 0) {
                    return (
                      <div className="px-4 py-12 text-center">
                        <CheckCircle2 className="mx-auto mb-3 text-slate-300" size={30} />
                        <p className="font-semibold text-slate-700">
                          {activeTab === "selesai"
                            ? "Belum ada pesanan selesai hari ini"
                            : "Tidak ada pesanan batal hari ini"}
                        </p>
                      </div>
                    );
                  }
                  return (
                    <div className="space-y-3">{list.map(renderCompactCard)}</div>
                  );
                })()
              )}
            </div>
          </section>
        </div>
      )}

      {detailOrder && renderDetail(detailOrder)}

      {/* printOrder hanya terisi dari klik di browser, aman portal. */}
      {printOrder && createPortal(renderReceipt(printOrder), document.body)}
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
 * Sumber badge bersama (module-level): SelfOrderNavBadge ter-mount
 * 2–3× sekaligus (sidebar, drawer, bottom nav) — semua berbagi satu
 * cache + satu fetch ke endpoint COUNT ringan /api/self-order/badge,
 * bukan daftar penuh /api/self-order/orders per mount. Refresh saat
 * mount pertama dan visibilitychange (listener global sekali),
 * request bersamaan di-dedupe, fetch ulang <2 detik diabaikan.
 * SelfOrderProvider ikut menerbitkan hitungan dari daftar yang
 * sudah ia ambil (publishSelfOrderBadgeCount) supaya badge langsung
 * segar sesudah aksi kasir tanpa fetch tambahan.
 */
let badgeCountCache = 0;
let badgeInFlight: Promise<void> | null = null;
let badgeLastFetchAt = 0;
let badgeVisibilityHandler: (() => void) | null = null;
const badgeListeners = new Set<() => void>();

// Halaman publik (menu, login, daftar, tracking): badge karyawan
// tidak boleh fetch sama sekali, termasuk dari listener visibility
// yang tertinggal sesudah logout/pindah halaman.
function isPublicBadgePath(): boolean {
  if (typeof window === "undefined") return true;
  const path = window.location.pathname;
  return (
    path === "/" ||
    path === "/login" ||
    path === "/daftar" ||
    path.startsWith("/tracking")
  );
}

function noteSelfOrderProviderMounted() {
  badgeLastFetchAt = Date.now();
}

function emitBadgeCount() {
  badgeListeners.forEach((listener) => listener());
}

function publishSelfOrderBadgeCount(count: number) {
  badgeLastFetchAt = Date.now();
  if (count !== badgeCountCache) {
    badgeCountCache = count;
    emitBadgeCount();
  }
}

function refreshSelfOrderBadge(minIntervalMs = 2000): Promise<void> {
  if (isPublicBadgePath()) return Promise.resolve();
  if (badgeInFlight) return badgeInFlight;
  if (Date.now() - badgeLastFetchAt < minIntervalMs) return Promise.resolve();
  badgeInFlight = (async () => {
    try {
      const res = await fetch("/api/self-order/badge", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      const count = Number(data.count);
      if (Number.isFinite(count)) publishSelfOrderBadgeCount(Math.max(0, count));
    } catch {
      // diam: badge bukan jalur kritis
    } finally {
      badgeLastFetchAt = Date.now();
      badgeInFlight = null;
    }
  })();
  return badgeInFlight;
}

function subscribeSelfOrderBadge(onChange: () => void): () => void {
  badgeListeners.add(onChange);
  if (!badgeVisibilityHandler) {
    badgeVisibilityHandler = () => {
      // Throttle 30 detik di jalur visibilitychange (mount tetap 2 dtk).
      if (document.visibilityState === "visible") void refreshSelfOrderBadge(30000);
    };
    document.addEventListener("visibilitychange", badgeVisibilityHandler);
  }
  void refreshSelfOrderBadge();
  return () => {
    badgeListeners.delete(onChange);
    // Subscriber terakhir pergi (logout/pindah ke halaman publik):
    // lepas listener supaya tidak ada fetch badge yatim.
    if (badgeListeners.size === 0 && badgeVisibilityHandler) {
      document.removeEventListener("visibilitychange", badgeVisibilityHandler);
      badgeVisibilityHandler = null;
    }
  };
}

/**
 * Badge nav (bottom nav mobile + sidebar desktop):
 * MENUNGGU_KONFIRMASI + SIAP. TANPA polling: dimuat saat mount
 * dan saat tab kembali fokus; bunyi/toast dari SelfOrderProvider.
 */
export function SelfOrderNavBadge({ className = "" }: { className?: string }) {
  const count = useSyncExternalStore(
    subscribeSelfOrderBadge,
    () => badgeCountCache,
    () => 0,
  );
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
