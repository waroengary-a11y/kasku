"use client";

import { requestPosJson } from "@/lib/pos-request";

import { useState, useMemo, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Banknote,
  Bike,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CreditCard,
  Landmark,
  Layers,
  LayoutGrid,
  LogOut,
  Menu,
  Minus,
  NotebookPen,
  Plus,
  Printer,
  QrCode,
  RotateCcw,
  ScanBarcode,
  Search,
  Settings,
  ShoppingCart,
  Store,
  Tag,
  ReceiptText,
  Truck,
  UserCheck,
  Users,
  UtensilsCrossed,
  Wallet,
  Trash2,
  X,
} from "lucide-react";

import {
  ChannelSettingsPayload, DEFAULT_CHANNEL_SETTINGS, ChannelId,
  CHANNEL_META, CHANNEL_IDS, resolveChannelPrice,
  getProductFixedCommission, calculateCartNetRevenue, DEFAULT_SCHEMES,
  getProductVariantGroups, isProductVisibleInChannel, findHiddenVariantOptions,
} from "@/lib/channel-settings";
import { ChannelLogo } from "@/components/ChannelLogo";
import {
  buildPaymentsPayload, fillLegRemaining, isSplitValid, removePayLeg,
  addPayLeg, splitChange, splitRemaining, startSplitLegs, togglePayMethod, type PayLeg,
} from "@/lib/pos-split";
import { useEmployeeNavigation } from "@/components/EmployeeNavigationProvider";
import { SelfOrderProvider } from "@/components/SelfOrderPanel";
import { buildVariantCartKey, normalizeItemNote, selectionsFromOptionIds } from "@/lib/pos-cart";
import { VoidTransactionButton } from "@/components/VoidTransactionButton";

interface ProductItem {
  id: string;
  imageKey: string | null;
  sku: string;
  name: string;
  unit: string;
  sellPrice: number;
  buyPrice: number;
  categoryId: string | null;
  categoryName: string;
}

interface CartItem {
  cartKey: string;
  product: ProductItem;
  qty: number;
  discountRp: number; // Diskon per-item dalam Rupiah (nominal)
  customPrice?: number; // Override harga jika diubah kasir
  variantsLabel?: string;
  variantsExtraPrice?: number;
  variantOptionIds?: string[];
  itemNote?: string;
}

interface CashAccount {
  id: string;
  name: string;
  balance?: number;
}

interface ActiveCashierShift {
  id: string;
  cashierId: string;
  cashierName: string;
  cashAccountId?: string;
  cashAccountName?: string;
  openingCash?: number;
  cashSales?: number;
  cashMovement?: number;
  otherCashMovement?: number;
  expectedCash?: number;
  openedAt: string;
  status: string;
}

interface CashierShiftStatus {
  activeShift: ActiveCashierShift | null;
  blocked: boolean;
  canClose: boolean;
}

// Cache status shift antar-mount Kasir dengan TTL 45 detik: bolak-balik
// Beranda <-> Kasir dalam jeda itu tidak fetch /api/pos/shift lagi.
// Buka/tutup shift memperbarui cache; lewat TTL tetap fetch segar
// (shift bisa ditutup owner dari perangkat lain).
const SHIFT_STATUS_CACHE_TTL_MS = 45000;
const cashierShiftStatusCache = new Map<
  string,
  { status: CashierShiftStatus; fetchedAt: number }
>();

function setShiftStatusCache(key: string, status: CashierShiftStatus) {
  cashierShiftStatusCache.set(key, { status, fetchedAt: Date.now() });
}

interface ClosedCashierShift {
  id: string;
  cashierId: string;
  cashierName: string;
  cashAccountName: string;
  openingCash: number;
  cashSales: number;
  cashMovement: number;
  otherCashMovement: number;
  expectedCash: number;
  closingCash: number;
  cashDifference: number;
  openedAt: string;
  closedAt: string;
}

export type CustomerChannel = ChannelId;

const fmtIDR = (n: number) =>
  new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(n || 0);

// "Rp 13.000" persis formatRupiah APK (fmtIDR menghasilkan "Rp13.000").
const fmtRp = (n: number) => `Rp ${Math.round(n || 0).toLocaleString("id-ID")}`;
const fmtRpCompact = (n: number) => `Rp${Math.round(n || 0).toLocaleString("id-ID")}`;
const parseRpInput = (v: string) => Number(v.replace(/[^0-9]/g, "")) || 0;
const fmtRpInput = (n: number) => (n > 0 ? n.toLocaleString("id-ID") : "");

// Emoji kategori sama persis APK (urutan cek sama).
function categoryIcon(name: string): string {
  const n = name.toLowerCase();
  if (n.includes("ayam")) return "🍗";
  if (n.includes("sambal") || n.includes("saus") || n.includes("cabe")) return "🌶️";
  if (n.includes("minum") || n.includes("es teh") || n.includes("jus")) return "🥤";
  if (n.includes("kopi")) return "☕";
  if (n.includes("teh")) return "🍵";
  if (n.includes("mie") || n.includes("indomie") || n.includes("noodle")) return "🍜";
  if (n.includes("nasi")) return "🍚";
  if (n.includes("goreng")) return "🍤";
  if (n.includes("sayur")) return "🥬";
  if (n.includes("dessert") || n.includes("puding") || n.includes("cake")) return "🍰";
  return "📦";
}

const CHANNEL_DISPLAY_NAME: Record<ChannelId, string> = {
  offline: "Take Away (Bawa Pulang)",
  gofood: "GoFood",
  grabfood: "GrabFood",
  shopeefood: "ShopeeFood",
};

// Tanggal transaksi pilihan Owner (Asia/Jakarta): default hari ini,
// boleh lampau untuk input susulan, masa depan ditolak server.
function jakartaTodayOnly(now = new Date()): string {
  return new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}
function shiftDateOnly(dateOnly: string, days: number): string {
  const [y, m, d] = dateOnly.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
function formatDateOnlyId(dateOnly: string): string {
  const [y, m, d] = dateOnly.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("id-ID", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });
}

export function PosClient({
  company,
  products,
  categories,
  cashAccounts,
  initialChannelSettings,
  allowedSalesChannels,
  isOwner,
  cashierId,
  userName = "Kasir",
}: {
  company: { id: string; name: string; address: string | null; phone: string | null };
  products: ProductItem[];
  categories: { id: string; name: string }[];
  cashAccounts: CashAccount[];
  initialChannelSettings?: ChannelSettingsPayload;
  allowedSalesChannels?: ChannelId[];
  isOwner: boolean;
  cashierId: string;
  userName?: string;
}) {
  const router = useRouter();
  const {
    registerLogoutHandler,
    setBottomNavHidden,
    setBottomNavLogoutError,
  } = useEmployeeNavigation();
  const channelSettings = initialChannelSettings ?? DEFAULT_CHANNEL_SETTINGS;
  const visibleChannels = CHANNEL_IDS.filter((channelId) => !allowedSalesChannels || allowedSalesChannels.includes(channelId));
  const shiftCacheKey = `${company.id}:${cashierId}`;

  const [channel, setChannel] = useState<ChannelId>(visibleChannels[0] ?? "offline");
  // Tanggal transaksi khusus Owner; kasir tidak melihat pemilihnya dan
  // server menolak tanggal kiriman non-owner.
  const [ownerTransDate, setOwnerTransDate] = useState(jakartaTodayOnly);
  const ownerDateIsToday = ownerTransDate === jakartaTodayOnly();
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const mobileAccountMenuRef = useRef<HTMLDivElement | null>(null);
  const desktopAccountMenuRef = useRef<HTMLDivElement | null>(null);
  const [selectedCat, setSelectedCat] = useState("all");
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const paymentAccountMappings = channelSettings.paymentAccountMappings ?? {};
  const defaultCashId = cashAccounts[0]?.id || "";
  const [selectedCashId, setSelectedCashId] = useState(
    paymentAccountMappings.Tunai && cashAccounts.some((account) => account.id === paymentAccountMappings.Tunai)
      ? paymentAccountMappings.Tunai
      : defaultCashId
  );
  const [paymentMethod, setPaymentMethod] = useState("Tunai");
  // Pembayaran gabungan (split) ala APK: null = mode tunggal.
  const [splitLegs, setSplitLegs] = useState<PayLeg[] | null>(null);
  const [channelSheetOpen, setChannelSheetOpen] = useState(false);
  const [legMethodPicker, setLegMethodPicker] = useState<string | null>(null);
  const [scanAlertOpen, setScanAlertOpen] = useState(false);
  const [successDetailOpen, setSuccessDetailOpen] = useState(true);
  const [successShowAllItems, setSuccessShowAllItems] = useState(false);
  const mutationIdRef = useRef<string | null>(null);
  const checkoutBusy = useRef(false);
  const pendingBody = useRef<string | null>(null);
  const [cashPickerOpen, setCashPickerOpen] = useState(false);
  const [balances, setBalances] = useState<Map<string, number> | null>(null);
  const [balanceFailed, setBalanceFailed] = useState(false);
  useEffect(() => {
    if (!cashPickerOpen || !cashAccounts.some(a => a.balance == null)) return;
    let active = true;
    setBalances(null);
    setBalanceFailed(false);
    void requestPosJson("/api/app/bootstrap?screen=kasir&cash=balances")
      .then(({ res, data }) => {
        if (!res.ok || !Array.isArray(data.cashAccounts)) throw new Error();
        if (active) setBalances(new Map<string, number>(data.cashAccounts.filter((a: CashAccount) => typeof a.balance === "number").map((a: CashAccount) => [a.id, a.balance])));
      })
      .catch(() => { if (active) setBalanceFailed(true); });
    return () => { active = false; };
  }, [cashPickerOpen, cashAccounts]);
  const [historyError, setHistoryError] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [posHistory, setPosHistory] = useState<Array<{
    id: string;
    transactionNo: string;
    invoiceNo: string | null;
    transDate: string;
    subtotal: number;
    discountTotal: number;
    commissionAmount: number;
    fixedFeeAmount: number;
    deliverySubsidy: number;
    grandTotal: number;
    channelId: string;
    channelName: string;
    cashierName: string;
    contactName: string;
    paymentMethod: string;
    cashAccountName: string | null;
    notes: string | null;
    cashierId: string | null;
    shiftId: string | null;
    voided?: boolean;
    canVoid?: boolean;
    reason?: string | null;
    items: { description: string; qty: number; unitPrice?: number; lineTotal?: number }[];
  }>>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  async function openPosHistory() {
    setHistoryOpen(true);
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const { res: response, data } = await requestPosJson("/api/pos/history");
      if (!response.ok || !Array.isArray(data.transactions)) throw new Error();
      setPosHistory(data.transactions);
    } catch {
      setHistoryError("Riwayat belum bisa dimuat.");
    } finally {
      setHistoryLoading(false);
    }
  }
  const [extraDiscountTotal, setExtraDiscountTotal] = useState<number>(0);
  const [deliverySubsidy, setDeliverySubsidy] = useState<number>(0);
  const [orderNotes, setOrderNotes] = useState("");
  const [tendered, setTendered] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [variantModalProduct, setVariantModalProduct] = useState<ProductItem | null>(null);
  const [variantSelections, setVariantSelections] = useState<Record<string, string[]>>({});
  const [variantError, setVariantError] = useState("");
  const [variantQty, setVariantQty] = useState(1);
  const [variantNote, setVariantNote] = useState("");
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [desktopPaymentOpen, setDesktopPaymentOpen] = useState(false);
  const [mobileCheckoutStep, setMobileCheckoutStep] = useState<"review" | "payment">("review");
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [shiftReady, setShiftReady] = useState(false);
  const [showShiftLoading, setShowShiftLoading] = useState(false);
  const [activeShift, setActiveShift] = useState<ActiveCashierShift | null>(null);
  const [shiftBlocked, setShiftBlocked] = useState(false);
  const [shiftMode, setShiftMode] = useState<"open" | "close" | null>(null);
  const [shiftBusy, setShiftBusy] = useState(false);
  const [shiftError, setShiftError] = useState("");
  const [openingCash, setOpeningCash] = useState("");
  const [openingCashAccountId, setOpeningCashAccountId] = useState(selectedCashId);
  const [closingCash, setClosingCash] = useState("");
  const [shiftSummary, setShiftSummary] = useState<ClosedCashierShift | null>(null);
  const [logoutAfterClose, setLogoutAfterClose] = useState(false);
  const [checkoutSuccess, setCheckoutSuccess] = useState<{
    invoiceNo: string;
    transactionNo: string;
    recapInvoiceNo?: string;
    isOnlineRecap?: boolean;
    channelName: string;
    notes?: string;
    subtotal: number;
    discountTotal: number;
    grossTotal: number;
    commissionAmount: number;
    fixedFeeAmount: number;
    deliverySubsidy: number;
    netRevenue: number;
    grandTotal: number;
    tenderedAmount: number;
    changeAmount: number;
    paymentMethod?: string;
    payments?: { method: string; amount: number }[];
    items: { name: string; qty: number; unitPrice: number; discountRp: number; total: number; imageKey?: string | null; productId?: string; note?: string }[];
    date: string;
    dateRaw?: string;
  } | null>(null);

  async function handleLogout() {
    if (activeShift && activeShift.cashierId === cashierId && !shiftBlocked) {
      await beginCloseShift(true);
      return;
    }
    await finishLogout();
  }

  const logoutHandlerRef = useRef(handleLogout);
  logoutHandlerRef.current = handleLogout;
  useEffect(
    () => registerLogoutHandler(() => logoutHandlerRef.current()),
    [registerLogoutHandler],
  );
  useEffect(() => {
    setBottomNavLogoutError(logoutError);
  }, [logoutError, setBottomNavLogoutError]);
  useEffect(() => () => {
    setBottomNavHidden(false);
    setBottomNavLogoutError("");
  }, [setBottomNavHidden, setBottomNavLogoutError]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      if (
        mobileAccountMenuRef.current?.contains(target) ||
        desktopAccountMenuRef.current?.contains(target)
      ) {
        return;
      }
      setAccountMenuOpen(false);
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setAccountMenuOpen(false);
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [accountMenuOpen]);

  function openMobileCart() {
    setBottomNavHidden(true);
    setMobileCheckoutStep("review");
    setMobileCartOpen(true);
  }

  function closeMobileCart() {
    setBottomNavHidden(false);
    setMobileCartOpen(false);
  }

  async function finishLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError("");
    try {
      const response = await fetch("/api/auth/session", { method: "POST" });
      if (response.status === 409) {
        setLoggingOut(false);
        setLogoutAfterClose(true);
        await beginCloseShift(true);
        return;
      }
      if (!response.ok) throw new Error("Logout gagal");
      router.replace("/login");
      router.refresh();
    } catch {
      setLogoutError("Tidak dapat keluar. Periksa koneksi lalu coba lagi.");
      setLoggingOut(false);
    }
  }

  function applyShiftStatus(status: CashierShiftStatus) {
    setActiveShift(status.activeShift);
    setShiftBlocked(status.blocked);
    if (status.activeShift?.cashAccountId && status.activeShift.cashierId === cashierId) {
      setSelectedCashId(status.activeShift.cashAccountId);
    }
  }

  async function requestShiftStatus(statusOnly = false): Promise<CashierShiftStatus> {
    const { res: response, data } = await requestPosJson(statusOnly ? "/api/pos/shift?view=status" : "/api/pos/shift");
    if (!response.ok) throw new Error(data.error || "Status shift tidak dapat dimuat.");
    const status: CashierShiftStatus = {
      activeShift: (data.activeShift ?? null) as ActiveCashierShift | null,
      blocked: Boolean(data.blocked),
      canClose: Boolean(data.canClose),
    };
    setShiftStatusCache(shiftCacheKey, status);
    return status;
  }

  async function refreshShift() {
    const status = await requestShiftStatus();
    applyShiftStatus(status);
    return { currentShift: status.activeShift, blocked: status.blocked, canClose: status.canClose };
  }

  async function beginCloseShift(alsoLogout: boolean) {
    setShiftBusy(true);
    setShiftError("");
    setLogoutAfterClose(alsoLogout);
    try {
      const latest = await refreshShift();
      if (!latest.currentShift) {
        setShiftMode(null);
        if (alsoLogout) await finishLogout();
        else if (!isOwner) setShiftMode("open");
        return;
      }
      if (!latest.canClose) {
        setShiftMode(null);
        setShiftBlocked(true);
        return;
      }
      setClosingCash("");
      setShiftMode("close");
    } catch (error) {
      setShiftError(error instanceof Error ? error.message : "Shift tidak dapat dimuat.");
    } finally {
      setShiftBusy(false);
    }
  }

  async function openShift() {
    // Pertahanan: owner tidak boleh membuka shift (server juga menolak 403).
    if (isOwner) {
      setShiftError("Owner tidak membuka shift. Owner berjualan tanpa shift.");
      setShiftMode(null);
      return;
    }
    const amount = Number(openingCash);
    if (!openingCashAccountId || openingCash === "" || !Number.isFinite(amount) || amount < 0) {
      setShiftError("Pilih akun Kas Tunai dan masukkan modal awal yang valid.");
      return;
    }
    setShiftBusy(true);
    setShiftError("");
    try {
      const { res: response, data } = await requestPosJson("/api/pos/shift", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "open", cashAccountId: openingCashAccountId, openingCash: amount }),
      }, 45_000);
      if (!response.ok) throw new Error(data.error || "Shift tidak dapat dibuka.");
      setShiftStatusCache(shiftCacheKey, {
        activeShift: data.activeShift as ActiveCashierShift,
        blocked: false,
        canClose: true,
      });
      setActiveShift(data.activeShift);
      setShiftBlocked(false);
      setSelectedCashId(data.activeShift.cashAccountId);
      setShiftMode(null);
      setOpeningCash("");
    } catch (error) {
      setShiftError(error instanceof Error ? error.message : "Shift tidak dapat dibuka.");
      if ((error instanceof Error ? error.message : "").includes("sedang digunakan")) {
        try { await refreshShift(); setShiftMode(null); } catch { /* keep the opening error visible */ }
      }
    } finally {
      setShiftBusy(false);
    }
  }

  async function closeShift() {
    const amount = Number(closingCash);
    if (!activeShift || !Number.isFinite(amount) || amount < 0) {
      setShiftError("Masukkan jumlah uang tunai hasil hitung yang valid.");
      return;
    }
    setShiftBusy(true);
    setShiftError("");
    try {
      const { res: response, data } = await requestPosJson("/api/pos/shift", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "close", shiftId: activeShift.id, closingCash: amount }),
      }, 45_000);
      if (!response.ok) throw new Error(data.error || "Shift tidak dapat ditutup.");
      setShiftStatusCache(shiftCacheKey, { activeShift: null, blocked: false, canClose: false });
      setShiftSummary(data.summary as ClosedCashierShift);
      setActiveShift(null);
      setShiftBlocked(false);
      setShiftMode(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Shift tidak dapat ditutup.";
      setShiftError(message);
      if (message.includes("Transaksi kasir masih diproses")) {
        try {
          await refreshShift();
          setClosingCash("");
        } catch {
          // Keep the close error visible; the retry action will load the latest status.
        }
      }
    } finally {
      setShiftBusy(false);
    }
  }

  async function finishShiftSummary(shouldLogout: boolean) {
    if (shouldLogout) {
      await finishLogout();
    } else {
      setShiftSummary(null);
      setLogoutAfterClose(false);
      // Owner yang baru menutup shift kasir tidak ditawari buka shift.
      if (!isOwner) setShiftMode("open");
      setShiftError("");
    }
  }

  async function retryShiftAfterClosing() {
    setShiftBusy(true);
    setShiftError("");
    try {
      const latest = await refreshShift();
      if (!latest.currentShift) {
        setShiftBlocked(false);
        setShiftMode(null);
        if (logoutAfterClose) await finishLogout();
        else if (!isOwner) setShiftMode("open");
      } else if (latest.canClose) {
        setShiftBlocked(false);
        setClosingCash("");
        setShiftMode("close");
      } else {
        setShiftBlocked(true);
      }
    } catch (error) {
      setShiftError(error instanceof Error ? error.message : "Status shift tidak dapat dimuat.");
    } finally {
      setShiftBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    let pendingCloseBeforeLogout = false;
    try {
      pendingCloseBeforeLogout = sessionStorage.getItem("kasku_close_shift_before_logout") === "1";
    } catch { /* ignore storage errors */ }

    const cachedEntry = cashierShiftStatusCache.get(shiftCacheKey);
    const cachedStatus = cachedEntry?.status;
    const cacheFresh =
      !!cachedEntry && Date.now() - cachedEntry.fetchedAt < SHIFT_STATUS_CACHE_TTL_MS;
    if (cachedStatus && !pendingCloseBeforeLogout) {
      applyShiftStatus(cachedStatus);
      setShiftReady(true);
      // Owner tidak membuka shift (4 Des 2026): jangan pernah sodorkan
      // modal Buka Shift ke owner, walau tidak ada shift aktif.
      setShiftMode(isOwner ? null : cachedStatus.activeShift ? null : "open");
      // Masih dalam TTL: cache cukup, jangan fetch ulang.
      if (cacheFresh) return;
    }

    async function loadShift() {
      try {
        const status = await requestShiftStatus(!pendingCloseBeforeLogout);
        if (cancelled) return;
        applyShiftStatus(status);
        setShiftError("");
        setShiftReady(true);
        // Owner tidak membuka shift (4 Des 2026): jangan pernah sodorkan
        // modal Buka Shift ke owner, walau tidak ada shift aktif.
        setShiftMode(isOwner ? null : status.activeShift ? null : "open");

        let closeBeforeLogout = false;
        try {
          closeBeforeLogout = sessionStorage.getItem("kasku_close_shift_before_logout") === "1";
          if (closeBeforeLogout) sessionStorage.removeItem("kasku_close_shift_before_logout");
        } catch { /* ignore storage errors */ }
        if (closeBeforeLogout) {
          if (status.activeShift?.cashierId === cashierId && status.canClose) {
            setLogoutAfterClose(true);
            setShiftMode("close");
            setShiftBlocked(false);
          } else if (status.activeShift?.cashierId === cashierId) {
            setLogoutAfterClose(true);
            setShiftBlocked(true);
          } else {
            void finishLogout();
          }
        }
      } catch (error) {
        if (!cancelled) {
          setShiftError(error instanceof Error ? error.message : "Status shift tidak dapat dimuat.");
          setShiftReady(true);
        }
      }
    }
    void loadShift();
    return () => { cancelled = true; };
  }, [cashierId, company.id, shiftCacheKey]);

  useEffect(() => {
    if (shiftReady) {
      setShowShiftLoading(false);
      return;
    }
    const timer = window.setTimeout(() => setShowShiftLoading(true), 250);
    return () => window.clearTimeout(timer);
  }, [shiftReady]);

  const activeChannelCfg = useMemo(
    () => channelSettings.channels.find((c) => c.channelId === channel) ?? channelSettings.channels[0],
    [channelSettings, channel]
  );
  const activeChannelMeta = CHANNEL_META[channel];

  // Harga per channel termasuk Harga UP (Pusat Harga): offline harga
  // pasang UP + diskon otomatis ke Harga Dasar; online UP penuh.
  const getProductPriceInfoForChannel = (p: ProductItem, targetChannel: ChannelId) =>
    resolveChannelPrice(p.sellPrice, p.id, targetChannel, channelSettings);

  const getProductPriceInfo = (p: ProductItem) => getProductPriceInfoForChannel(p, channel);

  const getProductPrice = (p: ProductItem) => getProductPriceInfo(p).price;

  // Menu yang tampil di channel Jenis Pesanan terpilih (Pusat Harga:
  // productChannelVisibility false = sembunyi di channel itu).
  const channelVisibleProducts = useMemo(
    () => products.filter((p) => isProductVisibleInChannel(channelSettings, p.id, channel)),
    [products, channelSettings, channel]
  );
  const visibleCategories = useMemo(
    () => categories.filter((c) => channelVisibleProducts.some((p) => p.categoryId === c.id)),
    [categories, channelVisibleProducts]
  );

  // Filter Produk (pencarian & kategori hanya dari menu yang tampil
  // di channel terpilih)
  const filteredProducts = useMemo(() => {
    return channelVisibleProducts.filter((p) => {
      const matchCat = selectedCat === "all" || p.categoryId === selectedCat;
      const q = search.trim().toLowerCase();
      const matchSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });
  }, [channelVisibleProducts, selectedCat, search]);

  // Cart operations
  // Ketuk kartu/tombol Tambah membuka popup Tambahkan Menu yang sama
  // di mobile + desktop. Dari tombol + baris keranjang, pilihan dan
  // catatan baris itu terisi lagi (qty mulai 1 untuk tambahan baru).
  function addToCart(p: ProductItem, prefill?: CartItem) {
    // Harga Dasar kosong (sellPrice 0, tanpa UP) tidak boleh dijual Rp0.
    if (getProductPriceInfo(p).payPrice <= 0) {
      setError(`Harga ${p.name} belum diisi. Isi Harga Dasar di Pusat Harga dulu sebelum menjual menu ini.`);
      return;
    }
    setError("");
    const groups = getProductVariantGroups(p.id, channelSettings, channel);
    if (groups.length > 0) {
      setVariantModalProduct(p);
      setVariantSelections(prefill ? selectionsFromOptionIds(groups, prefill.variantOptionIds) : {});
      setVariantError("");
      setVariantQty(1);
      setVariantNote(prefill?.itemNote ?? "");
      return;
    }
    const priceInfo = getProductPriceInfo(p);
    setCart((prev) => {
      const existing = prev.find((it) => it.cartKey === p.id);
      if (existing) {
        return prev.map((it) =>
          it.cartKey === p.id ? { ...it, qty: it.qty + 1 } : it
        );
      }
      // Diskon otomatis Harga UP (offline) langsung terisi; kasir tetap
      // bisa mengubahnya manual seperti diskon item biasa.
      return [...prev, { cartKey: p.id, product: p, qty: 1, discountRp: priceInfo.autoDiscountRp, customPrice: priceInfo.price }];
    });
  }

  function confirmAddWithVariants(options?: { qty?: number; note?: string }) {
    if (!variantModalProduct) return;
    const p = variantModalProduct;
    const groups = getProductVariantGroups(p.id, channelSettings, channel);
    const missingRequired = groups.filter((g) => g.required && (variantSelections[g.id] ?? []).length === 0);
    if (missingRequired.length > 0) {
      setVariantError(`Pilih variasi wajib terlebih dahulu: ${missingRequired.map((g) => g.name).join(", ")}.`);
      return;
    }
    setVariantError("");
    const chosenOptions = groups.flatMap((g) => {
      const selIds = variantSelections[g.id] ?? [];
      return g.options.filter((o) => selIds.includes(o.id));
    });
    const extraPrice = chosenOptions.reduce((s, o) => s + (o.extraPrice || 0), 0);
    const variantsLabel = chosenOptions.map((o) => o.name).join(", ");
    const qtyToAdd = Math.max(1, Math.floor(options?.qty ?? 1) || 1);
    const itemNote = normalizeItemNote(options?.note);
    const cartKey = buildVariantCartKey(p.id, chosenOptions.map((o) => o.id), itemNote);
    const unitPrice = getProductPrice(p) + extraPrice;
    const autoDiscountRp = getProductPriceInfo(p).autoDiscountRp;

    setCart((prev) => {
      const existing = prev.find((it) => it.cartKey === cartKey);
      if (existing) {
        return prev.map((it) =>
          it.cartKey === cartKey ? { ...it, qty: it.qty + qtyToAdd } : it
        );
      }
      return [
        ...prev,
        {
          cartKey,
          product: p,
          qty: qtyToAdd,
          discountRp: autoDiscountRp,
          customPrice: unitPrice,
          variantsLabel: variantsLabel || undefined,
          variantsExtraPrice: extraPrice,
          variantOptionIds: chosenOptions.map((o) => o.id),
          itemNote,
        },
      ];
    });
    setVariantModalProduct(null);
    setVariantSelections({});
    setVariantQty(1);
    setVariantNote("");
  }

  // Jika channel diganti, sesuaikan harga + diskon otomatis Harga UP
  // item di keranjang mengikuti channel tujuan.
  function handleChannelChange(newChannel: ChannelId) {
    setChannel(newChannel);
    setCart((prev) =>
      prev.map((it) => {
        const info = getProductPriceInfoForChannel(it.product, newChannel);
        return {
          ...it,
          customPrice: info.price + (it.variantsExtraPrice ?? 0),
          discountRp: info.autoDiscountRp,
        };
      })
    );
  }

  // Tombol + baris keranjang: produk bervariasi membuka popup variasi lagi
  // (kombinasi sama menggabung qty, kombinasi beda jadi baris baru);
  // produk tanpa variasi qty++ seperti biasa.
  function incrementItem(it: CartItem) {
    if (getProductPriceInfo(it.product).payPrice <= 0) {
      setError(`Harga ${it.product.name} belum diisi. Isi Harga Dasar di Pusat Harga dulu sebelum menjual menu ini.`);
      return;
    }
    if (getProductVariantGroups(it.product.id, channelSettings, channel).length > 0) {
      addToCart(it.product, it);
      return;
    }
    updateQty(it.cartKey, 1);
  }

  function updateQty(cartKey: string, delta: number) {
    setCart((prev) => {
      return prev
        .map((it) => {
          if (it.cartKey === cartKey) {
            const nextQty = it.qty + delta;
            return nextQty > 0 ? { ...it, qty: nextQty } : null;
          }
          return it;
        })
        .filter(Boolean) as CartItem[];
    });
  }

  function updateItemDiscount(cartKey: string, discountRp: number) {
    setCart((prev) =>
      prev.map((it) =>
        it.cartKey === cartKey ? { ...it, discountRp: Math.max(0, discountRp) } : it
      )
    );
  }

  function updateItemPrice(cartKey: string, newPrice: number) {
    setCart((prev) =>
      prev.map((it) =>
        it.cartKey === cartKey ? { ...it, customPrice: Math.max(0, newPrice) } : it
      )
    );
  }

  function removeItem(cartKey: string) {
    setCart((prev) => prev.filter((it) => it.cartKey !== cartKey));
  }

  function resetOrder() {
    if (pendingBody.current && !window.confirm("Pembayaran belum terkonfirmasi. Sudah memeriksa Riwayat POS dan ingin menghapus keranjang ini?")) return;
    pendingBody.current = null;
    mutationIdRef.current = null;
    setCart([]);
    setSplitLegs(null);
    setTendered(0);
    setExtraDiscountTotal(0);
    setDeliverySubsidy(0);
    setOrderNotes("");
    setError("");
    setDesktopPaymentOpen(false);
  }

  // Total Belanja sebelum diskon total
  const rawSubtotal = useMemo(() => {
    return cart.reduce((sum, item) => {
      const price = item.customPrice ?? getProductPrice(item.product);
      const lineRaw = price * item.qty;
      const lineDisc = Math.min(item.discountRp * item.qty, lineRaw);
      return sum + (lineRaw - lineDisc);
    }, 0);
  }, [cart, activeChannelCfg]);

  // Grand Total setelah diskon otomatis & diskon manual
  const grandTotal = Math.max(0, rawSubtotal - (Number(extraDiscountTotal) || 0));

  // Hitung estimasi potongan platform & penerimaan bersih untuk channel online
  const activeScheme = useMemo(
    () =>
      channelSettings.schemes.find((s) => s.id === activeChannelCfg?.defaultSchemeId) ??
      DEFAULT_SCHEMES[0],
    [channelSettings.schemes, activeChannelCfg]
  );

  const posCalcResult = useMemo(() => {
    const calcItems = cart.map((it) => {
      const price = it.customPrice ?? getProductPrice(it.product);
      const lineRaw = price * it.qty;
      const lineDisc = Math.min(it.discountRp * it.qty, lineRaw);
      const lineNet = lineRaw - lineDisc;
      return { productId: it.product.id, qty: it.qty, lineNet };
    });
    return calculateCartNetRevenue(
      calcItems,
      (Number(extraDiscountTotal) || 0),
      Number(deliverySubsidy) || 0,
      activeChannelCfg,
      activeScheme,
      channelSettings
    );
  }, [cart, extraDiscountTotal, deliverySubsidy, activeChannelCfg, activeScheme, channelSettings]);

  const netTotalToReceive = channel !== "offline" ? posCalcResult.netRevenue : grandTotal;

  const totalDiscountAmount = useMemo(() => {
    let itemDiscounts = 0;
    for (const item of cart) {
      const price = item.customPrice ?? getProductPrice(item.product);
      const lineRaw = price * item.qty;
      itemDiscounts += Math.min(item.discountRp * item.qty, lineRaw);
    }
    return itemDiscounts + (Number(extraDiscountTotal) || 0);
  }, [cart, extraDiscountTotal, activeChannelCfg]);

  const change = Math.max(0, (tendered || 0) - grandTotal);
  // Tunai: kasir memakai akun kas shiftnya; owner tanpa shift memakai akun
  // kas yang dipilih di pemilih Kas Tunai (default: pemetaan Tunai / akun pertama).
  const selectedPaymentAccountId = paymentMethod === "Tunai"
    ? (activeShift?.cashAccountId ?? selectedCashId)
    : paymentAccountMappings[paymentMethod];
  const selectedPaymentAccount = cashAccounts.find((account) => account.id === selectedPaymentAccountId);

  // --- Pembayaran gabungan (split) mobile, perilaku sama APK ---
  const availableMethods = isOwner
    ? ["Tunai", "QRIS", "Transfer Bank", "Kartu Debit"]
    : ["Tunai", "QRIS", "Transfer Bank"];
  const isSplit = splitLegs !== null && channel === "offline";
  const splitCashLeg = splitLegs?.find((leg) => leg.method === "Tunai");
  const splitValid = isSplit && isSplitValid(splitLegs, grandTotal, tendered);
  const splitChangeAmount = isSplit ? splitChange(splitLegs, tendered) : 0;
  const unmappedLegMethods = isSplit
    ? splitLegs
        .filter((leg) => leg.method !== "Tunai" && !paymentAccountMappings[leg.method])
        .map((leg) => leg.method)
    : [];
  const splitAccountMissing =
    isSplit &&
    (unmappedLegMethods.length > 0 ||
      (splitCashLeg !== undefined && !selectedPaymentAccountId));

  function handleToggleMethod(method: string) {
    if (!splitLegs && method !== paymentMethod) setTendered(0);
    const result = togglePayMethod(splitLegs, paymentMethod, method);
    setSplitLegs(result.legs);
    setPaymentMethod(result.singleMethod);
  }

  function startSplitPayment() {
    setSplitLegs(startSplitLegs(paymentMethod));
    setTendered(0);
  }

  function updateLegAmount(method: string, amount: number) {
    setSplitLegs((prev) =>
      prev ? prev.map((leg) => (leg.method === method ? { ...leg, amount } : leg)) : prev,
    );
  }

  function handleRemoveLeg(method: string) {
    if (!splitLegs) return;
    const result = removePayLeg(splitLegs, method, paymentMethod);
    setSplitLegs(result.legs);
    setPaymentMethod(result.singleMethod);
  }

  function changeLegMethod(fromMethod: string, toMethod: string) {
    setSplitLegs((prev) =>
      prev ? prev.map((leg) => (leg.method === fromMethod ? { ...leg, method: toMethod } : leg)) : prev,
    );
    setLegMethodPicker(null);
  }

  const cartQtyTotal = cart.reduce((sum, item) => sum + item.qty, 0);
  const grossSubtotal = cart.reduce((sum, item) => {
    const price = item.customPrice ?? getProductPrice(item.product);
    return sum + price * item.qty;
  }, 0);

  // Preset Uang Pas & Uang Pecahan Cepat
  const quickCashOptions = useMemo(() => {
    const target = isSplit ? (splitCashLeg?.amount ?? 0) : grandTotal;
    if (target <= 0) return [];
    const base = [target];
    const multiples = [10000, 20000, 50000, 100000];
    for (const m of multiples) {
      const ceilVal = Math.ceil(target / m) * m;
      if (!base.includes(ceilVal)) base.push(ceilVal);
    }
    return base.sort((a, b) => a - b).slice(0, 4);
  }, [grandTotal, isSplit, splitCashLeg?.amount]);

  // Baris keranjang lama yang variasinya tidak tampil di channel
  // terpilih: ditandai di keranjang dan checkout diblokir sampai
  // baris itu dihapus/diganti — tidak diam-diam hilang/berubah harga.
  const hiddenVariantLines = cart
    .map((it) => ({
      item: it,
      hidden: findHiddenVariantOptions(it.product.id, channelSettings, it.variantOptionIds, channel),
    }))
    .filter((x) => x.hidden.length > 0);

  async function handleCheckout() {
    if (checkoutBusy.current || cart.length === 0) return;
    if (hiddenVariantLines.length > 0) {
      const first = hiddenVariantLines[0];
      setError(
        `Variasi "${first.hidden.map((h) => h.optionName).join(", ")}" pada menu ${first.item.product.name} tidak tampil di channel ${CHANNEL_META[channel].name}. Hapus baris itu dari keranjang atau ganti Jenis Pesanan.`
      );
      return;
    }
    setError("");
    checkoutBusy.current = true;
    setLoading(true);

    try {
      const effectivePaymentMethod = channel !== "offline"
        ? CHANNEL_META[channel].name
        : isSplit
          ? splitLegs.map((leg) => leg.method).join(" + ")
          : paymentMethod;
      const checkoutAccountId = channel === "offline"
        ? (isSplit ? (activeShift?.cashAccountId ?? selectedCashId) : selectedPaymentAccountId)
        : selectedCashId || cashAccounts[0]?.id;
      if (isSplit && (!splitValid || splitAccountMissing)) {
        setError(
          unmappedLegMethods.length > 0
            ? `${unmappedLegMethods.join(", ")} belum dipetakan. Minta owner mengaturnya di Pemetaan Pembayaran POS.`
            : "Pembayaran gabungan belum pas dengan total tagihan.",
        );
        setLoading(false);
        return;
      }
      if (channel === "offline" && !isSplit && !selectedPaymentAccount) {
        const message = paymentMethod === "Tunai"
          ? (isOwner ? "Belum ada akun kas tunai. Tambahkan akun kas di Kas & Bank sebelum berjualan." : "Akun kas shift belum tersedia. Buka shift dengan akun kas yang sesuai.")
          : `Metode ${paymentMethod} belum dipetakan. Minta owner mengaturnya di Pemetaan Pembayaran POS.`;
        setError(message);
        setLoading(false);
        return;
      }
      const body = JSON.stringify({
        cashAccountId: checkoutAccountId,
        paymentMethod: effectivePaymentMethod,
        ...(isSplit ? { payments: buildPaymentsPayload(splitLegs, tendered) } : {}),
        clientMutationId: (mutationIdRef.current ??= crypto.randomUUID()),
        ...(isOwner && !ownerDateIsToday ? { transDate: ownerTransDate } : {}),
        tenderedAmount: channel === "offline" && !isSplit && paymentMethod === "Tunai" ? (tendered || netTotalToReceive) : netTotalToReceive,
        channelId: channel,
        channel: CHANNEL_META[channel].name,
        schemeId: activeChannelCfg?.defaultSchemeId,
        extraDiscount: Number(extraDiscountTotal) || 0,
        deliverySubsidy: Number(deliverySubsidy) || 0,
        notes: orderNotes.trim() || undefined,
        items: cart.map((it) => ({
          productId: it.product.id,
          qty: it.qty,
          unitPrice: it.customPrice ?? getProductPrice(it.product),
          discountRp: it.discountRp,
          variantOptionIds: it.variantOptionIds ?? [],
          variantsLabel:
            [it.variantsLabel, it.itemNote ? `Catatan: ${it.itemNote}` : undefined]
              .filter(Boolean)
              .join(", ") || undefined,
        })),
      });
      if (pendingBody.current && pendingBody.current !== body) {
        setError("Pesanan sebelumnya belum terkonfirmasi. Periksa Riwayat POS sebelum mengosongkan keranjang atau mengubah pesanan.");
        return;
      }
      const wasPending = pendingBody.current !== null;
      pendingBody.current = body;
      const { res, data } = await requestPosJson("/api/pos/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" }, body,
      }, 45_000);
      if (!res.ok) {
        if (res.status >= 500 || res.status === 429 || res.status === 408) {
          setError("Status pembayaran belum pasti. Cek Riwayat POS. Jika belum tercatat, coba lagi dengan pesanan yang sama.");
        } else {
          if (!wasPending) pendingBody.current = null;
          setError(data.error || "Gagal memproses transaksi kasir.");
        }
        return;
      }
      if (!data.invoice?.transactionNo) throw new Error("Konfirmasi tidak lengkap.");
      pendingBody.current = null;
      // Replay tidak menyimpan uang diserahkan. Gunakan kembali nominal
      // dari permintaan identik agar kembalian di struk tidak menjadi nol.
      const replayCash = data.replayed && channel === "offline" && tendered > 0 &&
        (isSplit ? splitLegs.some(leg => leg.method === "Tunai") : paymentMethod === "Tunai");

      setCheckoutSuccess({
        invoiceNo: data.invoice.invoiceNo,
        transactionNo: data.invoice.transactionNo,
        recapInvoiceNo: data.invoice.recapInvoiceNo,
        isOnlineRecap: Boolean(data.invoice.isOnlineRecap),
        channelName: CHANNEL_META[channel].name,
        notes: orderNotes.trim() || undefined,
        subtotal: rawSubtotal,
        discountTotal: totalDiscountAmount,
        grossTotal: rawSubtotal,
        commissionAmount: data.invoice.commissionAmount || 0,
        fixedFeeAmount: data.invoice.fixedFeeAmount || 0,
        deliverySubsidy: Number(deliverySubsidy) || 0,
        netRevenue: data.invoice.netRevenue ?? data.invoice.grandTotal,
        grandTotal: data.invoice.grandTotal,
        tenderedAmount: replayCash ? tendered : data.invoice.tenderedAmount,
        changeAmount: replayCash
          ? isSplit ? splitChangeAmount : Math.max(0, tendered - data.invoice.grandTotal)
          : data.invoice.changeAmount,
        paymentMethod: data.invoice.paymentMethod ?? effectivePaymentMethod,
        payments: Array.isArray(data.invoice.payments)
          ? data.invoice.payments.map((leg: { method: string; amount: number }) => ({ method: leg.method, amount: leg.amount }))
          : isSplit
            ? splitLegs.map((leg) => ({ method: leg.method, amount: leg.amount }))
            : undefined,
        items: cart.map((it) => {
          const price = it.customPrice ?? getProductPrice(it.product);
          const lineRaw = price * it.qty;
          const lineNet = lineRaw - Math.min(it.discountRp * it.qty, lineRaw);
          return {
            name: it.variantsLabel ? `${it.product.name} [${it.variantsLabel}]` : it.product.name,
            qty: it.qty,
            unitPrice: price,
            discountRp: it.discountRp,
            total: lineNet,
            imageKey: it.product.imageKey,
            productId: it.product.id,
            note: it.itemNote,
          };
        }),
        date: isOwner && !ownerDateIsToday
          ? `${formatDateOnlyId(ownerTransDate)} (tanggal transaksi pilihan Owner)`
          : new Date().toLocaleString("id-ID"),
        dateRaw: data.invoice.transDate ?? data.invoice.createdAt ?? new Date().toISOString(),
      });
      setSuccessDetailOpen(true);
      setSuccessShowAllItems(false);
      mutationIdRef.current = null;
      // Sesudah checkout berhasil tanggal kembali ke hari ini supaya
      // transaksi berikutnya tidak ikut mundur tanpa sadar.
      setOwnerTransDate(jakartaTodayOnly());

      resetOrder();
    } catch {
      setError("Pembayaran belum terkonfirmasi. Cek Riwayat POS sebelum mencoba lagi dengan pesanan yang sama.");
    } finally {
      checkoutBusy.current = false;
      setLoading(false);
    }
  }

  return (
    <SelfOrderProvider
      tunaiCashAccountId={activeShift?.cashAccountId ?? selectedCashId}
      qrisCashAccountId={paymentAccountMappings.QRIS}
      isOwner={isOwner}
    >
    {loading && <div role="status" className="fixed inset-0 z-[9999] grid place-items-center bg-slate-900/40"><span className="rounded-xl bg-white p-4 font-semibold">Menunggu konfirmasi pembayaran…</span></div>}
    <div inert={loading} className="min-h-screen lg:h-screen lg:overflow-hidden bg-[#eef2ff] lg:bg-slate-100 flex flex-col pb-28 lg:pb-0 print:min-h-0 print:h-auto print:overflow-visible print:bg-white print:pb-0">
      {/* Header mobile sama APK: biru flat, judul kiri, avatar kasir / hamburger owner */}
      <header className="lg:hidden bg-[#1d4ed8] text-white px-3 py-3 flex items-center gap-3 sticky top-0 z-30 print:hidden">
        <Link prefetch={false} href="/home" className="p-1.5 -ml-1.5 text-white" aria-label="Kembali ke Beranda">
          <ArrowLeft size={24} />
        </Link>
        <div className="flex-1 min-w-0">
          <div className="text-xl font-extrabold leading-tight truncate">Kasir POS</div>
          {isOwner && (
            <div className="text-xs text-white/85 mt-px truncate">Transaksi Penjualan</div>
          )}
        </div>
        {isOwner ? (
          <Link prefetch={false} href="/home" className="flex h-10 w-10 items-center justify-center text-white" aria-label="Menu">
            <Menu size={22} />
          </Link>
        ) : (
          <div ref={mobileAccountMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setAccountMenuOpen((open) => !open)}
              aria-expanded={accountMenuOpen}
              aria-label="Menu akun"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-white/40 bg-white/25 text-base font-extrabold text-white"
            >
              {userName.slice(0, 1).toUpperCase()}
            </button>
            {accountMenuOpen && (
              <div className="absolute right-0 top-full mt-3 w-62 max-w-[calc(100vw-24px)] rounded-2xl border border-slate-200 bg-white p-2 text-slate-800 shadow-xl z-50">
                <span className="absolute -top-1.5 right-6 h-3 w-3 rotate-45 border-l border-t border-slate-200 bg-white" />
                <div className="relative flex items-center gap-3 px-2 py-2">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#dbeafe] text-base font-extrabold text-[#1d4ed8]">
                    {userName.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold text-slate-900">{userName}</span>
                    <span className="block truncate text-xs text-slate-500">{company.name}</span>
                  </span>
                </div>
                <Link prefetch={false}
                  href="/kehadiran"
                  onClick={() => setAccountMenuOpen(false)}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <UserCheck size={16} className="shrink-0" />
                  <span className="flex-1">Kehadiran</span>
                </Link>
                <Link prefetch={false}
                  href="/pengaturan"
                  onClick={() => setAccountMenuOpen(false)}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Settings size={16} className="shrink-0" />
                  <span className="flex-1">Pengaturan</span>
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    void handleLogout();
                  }}
                  disabled={loggingOut}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                >
                  <LogOut size={16} className="shrink-0" />
                  <span className="flex-1">{loggingOut ? "Memproses…" : "Keluar"}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </header>

      {/* Desktop Top Bar Kasir: dua baris bersih, tidak ada teks patah/terpotong.
          Baris 1 judul + toko + channel + avatar; baris 2 tanggal Owner + kas/riwayat/shift. */}
      <header className="hidden lg:flex print:hidden bg-white border-b border-slate-200 px-4 py-2 flex-col gap-2 sticky top-0 z-30">
        <div className="flex items-center gap-3">
          <Link prefetch={false}
            href="/home"
            className="inline-flex p-2 -ml-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition shrink-0"
            title="Kembali ke Beranda KASKU"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <h1 className="font-extrabold text-slate-900 text-xl leading-none whitespace-nowrap shrink-0">Kasir POS</h1>
          <span className="text-xs font-semibold bg-blue-100 text-blue-700 px-2.5 py-1 rounded-full truncate max-w-[220px]">
            {company.name}
          </span>
          <div className="ml-auto flex items-center gap-3 shrink-0">
            <div className="flex items-center bg-slate-100 p-1 rounded-2xl border border-slate-200 shrink-0">
              <Users className="w-4 h-4 text-slate-500 ml-2 mr-1 shrink-0" />
              <div className="flex gap-1 shrink-0">
                {visibleChannels.map((cid) => {
                  const meta = CHANNEL_META[cid];
                  return (
                    <button
                      key={cid}
                      type="button"
                      onClick={() => handleChannelChange(cid)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                        channel === cid
                          ? "bg-white text-slate-900 shadow-xs border border-slate-200"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <ChannelLogo channelId={cid} size={16} />
                      <span>{meta.badge}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div ref={desktopAccountMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setAccountMenuOpen((open) => !open)}
                aria-expanded={accountMenuOpen}
                aria-label="Menu akun"
                title="Menu akun"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white hover:bg-blue-700 transition"
              >
                {userName.slice(0, 1).toUpperCase()}
              </button>
              {accountMenuOpen && (
                <div className="absolute right-0 top-full mt-2 w-60 rounded-2xl border border-slate-200 bg-white p-2 text-slate-800 shadow-xl z-50">
                  <div className="border-b border-slate-100 px-3 py-2">
                    <p className="truncate text-sm font-bold text-slate-900">{userName}</p>
                    <p className="truncate text-xs text-slate-500">{company.name}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      void handleLogout();
                    }}
                    disabled={loggingOut}
                    className="mt-1.5 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <LogOut size={16} className="shrink-0" />
                    <span className="flex-1">{loggingOut ? "Memproses…" : "Keluar / Tutup Shift"}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isOwner && (
            <>
              <span className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500 whitespace-nowrap">Tanggal Transaksi</span>
              <button
                type="button"
                onClick={() => setOwnerTransDate(jakartaTodayOnly())}
                className={`h-9 rounded-xl px-3 text-xs font-bold whitespace-nowrap shrink-0 ${ownerDateIsToday ? "bg-blue-600 text-white" : "border border-slate-200 bg-white text-slate-700"}`}
              >
                Hari Ini
              </button>
              <button
                type="button"
                onClick={() => setOwnerTransDate(shiftDateOnly(jakartaTodayOnly(), -1))}
                className={`h-9 rounded-xl px-3 text-xs font-bold whitespace-nowrap shrink-0 ${ownerTransDate === shiftDateOnly(jakartaTodayOnly(), -1) ? "bg-blue-600 text-white" : "border border-slate-200 bg-white text-slate-700"}`}
              >
                Kemarin
              </button>
              <input
                type="date"
                value={ownerTransDate}
                max={jakartaTodayOnly()}
                onChange={(e) => { if (e.target.value) setOwnerTransDate(e.target.value); }}
                aria-label="Tanggal transaksi"
                title={ownerDateIsToday ? "Tanggal transaksi" : `Tanggal transaksi: ${formatDateOnlyId(ownerTransDate)} (bukan hari ini)`}
                className={`h-9 rounded-xl border px-2.5 text-xs font-semibold shrink-0 ${ownerDateIsToday ? "border-slate-200 bg-white text-slate-800" : "border-amber-300 bg-amber-50 text-amber-800"}`}
              />
              {!ownerDateIsToday && (
                <span className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 whitespace-nowrap">
                  {formatDateOnlyId(ownerTransDate)} (bukan hari ini)
                </span>
              )}
              <span className="mx-1 h-6 w-px bg-slate-200 shrink-0" aria-hidden="true" />
            </>
          )}
          {channel === "offline" && (
            activeShift?.status === "OPEN" && activeShift.cashAccountName ? (
              <span
                title="Akun kas tunai dikunci selama shift ini aktif"
                className="inline-flex h-9 max-w-[240px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 shrink-0"
              >
                <Wallet size={15} className="shrink-0 text-blue-600" />
                <span className="truncate">{activeShift.cashAccountName}</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setCashPickerOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Wallet size={15} className="shrink-0 text-blue-600" />
                <span>Kas Tunai</span>
              </button>
            )
          )}
          <button
            type="button"
            onClick={() => void openPosHistory()}
            title="Riwayat POS"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <ReceiptText size={15} className="shrink-0 text-blue-600" />
            <span>Riwayat POS</span>
          </button>
          {activeShift?.status === "OPEN" && (activeShift.cashierId === cashierId || isOwner) && (
            <button
              type="button"
              onClick={() => void beginCloseShift(false)}
              disabled={shiftBusy}
              title="Tutup Shift"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              <Wallet size={15} className="shrink-0" />
              <span>Tutup Shift</span>
            </button>
          )}
        </div>
      </header>

      {/* Tanggal transaksi khusus Owner: input susulan tanggal lampau.
          Kasir tidak melihat bar ini. */}
      {isOwner && (
        <section className="print:hidden border-b border-slate-200 bg-white px-3 py-2.5 sm:px-4 lg:hidden">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
              Tanggal Transaksi
            </span>
            <button
              type="button"
              onClick={() => setOwnerTransDate(jakartaTodayOnly())}
              className={`min-h-9 rounded-xl px-3 text-xs font-bold ${ownerDateIsToday ? "bg-blue-600 text-white" : "border border-slate-200 bg-white text-slate-700"}`}
            >
              Hari Ini
            </button>
            <button
              type="button"
              onClick={() => setOwnerTransDate(shiftDateOnly(jakartaTodayOnly(), -1))}
              className={`min-h-9 rounded-xl px-3 text-xs font-bold ${ownerTransDate === shiftDateOnly(jakartaTodayOnly(), -1) ? "bg-blue-600 text-white" : "border border-slate-200 bg-white text-slate-700"}`}
            >
              Kemarin
            </button>
            <input
              type="date"
              value={ownerTransDate}
              max={jakartaTodayOnly()}
              onChange={(e) => { if (e.target.value) setOwnerTransDate(e.target.value); }}
              aria-label="Tanggal transaksi"
              className="min-h-9 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
            />
            {!ownerDateIsToday && (
              <span className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
                Tanggal transaksi: {formatDateOnlyId(ownerTransDate)} (bukan hari ini)
              </span>
            )}
          </div>
        </section>
      )}

      {/* Cash account and POS history have their own toolbar, separate from channel navigation. */}
      <section className="print:hidden hidden border-b border-slate-200 bg-white px-3 py-2.5 sm:px-4">
        <div className="grid w-full grid-cols-2 gap-2 lg:flex lg:items-center lg:justify-end">
          {channel === "offline" && (
            activeShift?.status === "OPEN" && activeShift.cashAccountName ? (
              <span
                title="Akun kas tunai dikunci selama shift ini aktif"
                className="inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 sm:flex-none sm:px-3"
              >
                <Wallet size={15} className="shrink-0 text-blue-600" />
                <span className="truncate">{activeShift.cashAccountName}</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setCashPickerOpen(true)}
                className="inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:flex-none sm:px-3"
              >
                <Wallet size={15} className="shrink-0 text-blue-600" />
                <span>Kas Tunai</span>
              </button>
            )
          )}
          <button
            type="button"
            onClick={() => void openPosHistory()}
            className="inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:flex-none sm:px-3"
          >
            <ReceiptText size={15} className="shrink-0 text-blue-600" />
            <span>Riwayat POS</span>
          </button>
          {activeShift?.status === "OPEN" && (activeShift.cashierId === cashierId || isOwner) && (
            <button
              type="button"
              onClick={() => void beginCloseShift(false)}
              disabled={shiftBusy}
              className="col-span-2 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100 lg:col-auto"
            >
              <Wallet size={15} className="shrink-0" />
              Tutup Shift
            </button>
          )}
        </div>
      </section>

      {((!shiftReady && showShiftLoading) || shiftMode || (shiftBlocked && !isOwner) || shiftSummary || (shiftError && !activeShift && !isOwner)) && (
        <div className="print:hidden fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/55 p-0 sm:items-center sm:p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="pos-shift-title" className="max-h-[92vh] w-full overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:max-w-lg sm:rounded-2xl sm:p-6">
            {!shiftReady ? (
              <div className="py-12 text-center">
                <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-4 border-blue-100 border-t-blue-600" />
                <h2 id="pos-shift-title" className="font-bold text-slate-900">Memeriksa shift kasir</h2>
                <p className="mt-2 text-sm text-slate-500">Kasir POS disiapkan sebentar.</p>
              </div>
            ) : shiftMode === "open" ? (
              <form onSubmit={(event) => { event.preventDefault(); void openShift(); }} className="space-y-4">
                <div>
                  <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700"><Wallet size={22} /></span>
                  <h2 id="pos-shift-title" className="text-xl font-bold text-slate-900">Buka Shift Kasir</h2>
                  <p className="mt-1 text-sm leading-5 text-slate-500">Catat modal awal uang tunai. Waktu buka juga dipakai sebagai waktu masuk kerja.</p>
                </div>
                {cashAccounts.length === 0 ? (
                  <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">Belum ada akun Kas/Bank. Tambahkan akun kas sebelum membuka shift.</p>
                ) : (
                  <>
                    <label className="block text-sm font-medium text-slate-700">
                      Akun pencatatan kas
                      <span className="mt-1.5 flex flex-wrap lg:hidden">
                        {cashAccounts
                          .filter((account) => cashAccounts.some((a) => a.name.toLowerCase().includes("tunai")) ? account.name.toLowerCase().includes("tunai") : true)
                          .map((account) => (
                            <button
                              key={account.id}
                              type="button"
                              onClick={() => setOpeningCashAccountId(account.id)}
                              className={`mb-2 mr-2 rounded-full border px-3 py-2 text-sm ${openingCashAccountId === account.id ? "border-[#2563eb] bg-[#dbeafe]" : "border-slate-300 bg-white"}`}
                            >
                              {account.name}
                            </button>
                          ))}
                      </span>
                      <select value={openingCashAccountId} onChange={(event) => setOpeningCashAccountId(event.target.value)} className="mt-1.5 hidden min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm lg:block">
                        {cashAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                      </select>
                      <span className="mt-1 block text-xs font-normal text-slate-500">Pilih akun untuk uang fisik di laci, misalnya Kas Tunai.</span>
                    </label>
                    <label className="block text-sm font-medium text-slate-700">
                      Modal awal (uang yang ada di laci)
                      <div className="mt-1.5 flex min-h-11 items-center rounded-xl border border-slate-300 px-3 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100">
                        <span className="mr-2 text-sm text-slate-500">Rp</span>
                        <input autoFocus type="number" min="0" step="1000" inputMode="numeric" value={openingCash} onChange={(event) => setOpeningCash(event.target.value)} placeholder="0" className="w-full bg-transparent text-right text-base font-semibold outline-none" />
                      </div>
                    </label>
                  </>
                )}
                {shiftError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{shiftError}</p>}
                <button type="submit" disabled={shiftBusy || cashAccounts.length === 0 || openingCash === ""} className="min-h-12 w-full rounded-xl bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">
                  {shiftBusy ? "Membuka shift…" : "Mulai Shift dan Masuk Kasir"}
                </button>
                <button type="button" onClick={() => void finishLogout()} disabled={shiftBusy} className="min-h-11 w-full rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Keluar</button>
              </form>
            ) : shiftMode === "close" && activeShift ? (
              <form onSubmit={(event) => { event.preventDefault(); void closeShift(); }} className="space-y-4">
                <div>
                  <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-700"><Wallet size={22} /></span>
                  <h2 id="pos-shift-title" className="text-xl font-bold text-slate-900">Tutup Shift dan Hitung Kas</h2>
                  <p className="mt-1 text-sm text-slate-500">Shift {activeShift.cashierName} · {activeShift.cashAccountName}</p>
                </div>
                <div className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
                  <div className="flex justify-between gap-3"><span className="text-slate-500">Modal awal</span><strong>{fmtIDR(activeShift.openingCash ?? 0)}</strong></div>
                  <div className="flex justify-between gap-3"><span className="text-slate-500">Penjualan tunai</span><strong>{fmtIDR(activeShift.cashSales ?? 0)}</strong></div>
                  <div className="flex justify-between gap-3"><span className="text-slate-500">Mutasi kas lain (masuk/keluar)</span><strong className={(activeShift.otherCashMovement ?? 0) < 0 ? "text-rose-600" : "text-slate-700"}>{(activeShift.otherCashMovement ?? 0) > 0 ? "+" : (activeShift.otherCashMovement ?? 0) < 0 ? "−" : ""}{fmtIDR(Math.abs(activeShift.otherCashMovement ?? 0))}</strong></div>
                  <div className="flex justify-between gap-3 border-t border-slate-200 pt-2 text-base"><span className="font-semibold text-slate-700">Kas seharusnya ada</span><strong className="text-blue-700">{fmtIDR(activeShift.expectedCash ?? activeShift.openingCash ?? 0)}</strong></div>
                </div>
                <label className="block text-sm font-medium text-slate-700">
                  Uang tunai yang benar-benar dihitung
                  <div className="mt-1.5 flex min-h-12 items-center rounded-xl border border-slate-300 px-3 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100">
                    <span className="mr-2 text-sm text-slate-500">Rp</span>
                    <input autoFocus type="number" min="0" step="1000" inputMode="numeric" value={closingCash} onChange={(event) => setClosingCash(event.target.value)} placeholder="Hitung uang di laci" className="w-full bg-transparent text-right text-base font-semibold outline-none" />
                  </div>
                </label>
                {closingCash !== "" && Number.isFinite(Number(closingCash)) && (
                  <p className="flex justify-between rounded-xl bg-blue-50 px-3 py-2.5 text-sm"><span className="text-slate-600">Perkiraan selisih</span><strong className={Number(closingCash) - (activeShift.expectedCash ?? 0) < 0 ? "text-rose-600" : "text-blue-700"}>{Number(closingCash) - (activeShift.expectedCash ?? 0) < 0 ? "−" : "+"}{fmtIDR(Math.abs(Number(closingCash) - (activeShift.expectedCash ?? 0)))}</strong></p>
                )}
                {shiftError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{shiftError}</p>}
                <button type="submit" disabled={shiftBusy || closingCash === ""} className="min-h-12 w-full rounded-xl bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">{shiftBusy ? "Menutup shift…" : "Simpan Hitung Kas dan Tutup Shift"}</button>
                {!logoutAfterClose && !shiftBlocked && <button type="button" onClick={() => setShiftMode(null)} disabled={shiftBusy} className="min-h-11 w-full rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50">Kembali ke Kasir</button>}
              </form>
            ) : shiftSummary ? (
              <div className="space-y-4">
                <div>
                  <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><CheckCircle2 size={22} /></span>
                  <h2 id="pos-shift-title" className="text-xl font-bold text-slate-900">Shift Ditutup</h2>
                  <p className="mt-1 text-sm text-slate-500">Kasir {shiftSummary.cashierName} · {shiftSummary.cashAccountName}</p>
                </div>
                <div className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
                  <div className="flex justify-between gap-3"><span className="text-slate-500">Modal awal</span><strong>{fmtIDR(shiftSummary.openingCash)}</strong></div>
                  <div className="flex justify-between gap-3"><span className="text-slate-500">Penjualan tunai</span><strong>{fmtIDR(shiftSummary.cashSales)}</strong></div>
                  <div className="flex justify-between gap-3"><span className="text-slate-500">Mutasi kas lain (masuk/keluar)</span><strong className={shiftSummary.otherCashMovement < 0 ? "text-rose-600" : "text-slate-700"}>{shiftSummary.otherCashMovement > 0 ? "+" : shiftSummary.otherCashMovement < 0 ? "−" : ""}{fmtIDR(Math.abs(shiftSummary.otherCashMovement))}</strong></div>
                  <div className="flex justify-between gap-3 border-t border-slate-200 pt-2"><span className="font-semibold text-slate-700">Kas seharusnya</span><strong>{fmtIDR(shiftSummary.expectedCash)}</strong></div>
                  <div className="flex justify-between gap-3"><span className="font-semibold text-slate-700">Kas dihitung</span><strong>{fmtIDR(shiftSummary.closingCash)}</strong></div>
                  <div className="flex justify-between gap-3 border-t border-slate-200 pt-2 text-base"><span className="font-semibold text-slate-700">Selisih</span><strong className={shiftSummary.cashDifference < 0 ? "text-rose-600" : shiftSummary.cashDifference > 0 ? "text-amber-600" : "text-emerald-700"}>{shiftSummary.cashDifference < 0 ? "−" : shiftSummary.cashDifference > 0 ? "+" : ""}{fmtIDR(Math.abs(shiftSummary.cashDifference))}</strong></div>
                </div>
                {logoutError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{logoutError}</p>}
                {isOwner && shiftSummary.cashierId !== cashierId ? (
                  <button type="button" onClick={() => { setShiftSummary(null); setLogoutAfterClose(false); router.replace("/home"); }} className="min-h-12 w-full rounded-xl bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-700">Kembali ke Beranda</button>
                ) : (
                  <button type="button" onClick={() => void finishShiftSummary(logoutAfterClose)} className="min-h-12 w-full rounded-xl bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-700">{logoutAfterClose ? "Selesai dan Keluar" : "Buka Shift Berikutnya"}</button>
                )}
                {!logoutAfterClose && !(isOwner && shiftSummary.cashierId !== cashierId) && <button type="button" onClick={() => void finishShiftSummary(true)} className="min-h-11 w-full rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50">Selesai dan Keluar</button>}
              </div>
            ) : shiftBlocked && activeShift ? (
              <div className="space-y-4 text-center">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-700"><Users size={22} /></span>
                <div>
                  <h2 id="pos-shift-title" className="text-xl font-bold text-slate-900">"Shift sedang ditutup"</h2>
                  <p className="mt-2 text-sm leading-5 text-slate-600">"Penutupan kas sedang diproses. Tunggu sebentar lalu muat ulang status shift."</p>
                </div>
                {shiftError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{shiftError}</p>}
                {activeShift.status === "OPEN" && (activeShift.cashierId === cashierId || isOwner) && <button type="button" onClick={() => void beginCloseShift(false)} disabled={shiftBusy} className="min-h-12 w-full rounded-xl bg-amber-500 px-4 text-sm font-bold text-white hover:bg-amber-600 disabled:opacity-50">Tutup Shift dan Hitung Kas</button>}
                {activeShift.status === "CLOSING" && <button type="button" onClick={() => void retryShiftAfterClosing()} disabled={shiftBusy} className="min-h-11 w-full rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-50">{shiftBusy ? "Memeriksa…" : "Muat Ulang Status Shift"}</button>}
                <button type="button" onClick={() => void finishLogout()} className="min-h-11 w-full rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50">Keluar dari akun</button>
              </div>
            ) : (
              <div className="space-y-4 text-center">
                <h2 id="pos-shift-title" className="text-lg font-bold text-slate-900">Status shift belum tersedia</h2>
                <p role="alert" className="text-sm text-rose-700">{shiftError || "Periksa koneksi database sebelum membuka kasir."}</p>
                <button type="button" onClick={() => { setShiftReady(false); setShiftError(""); void refreshShift().then((state) => { if (!state.currentShift && !isOwner) setShiftMode("open"); }).catch((error) => setShiftError(error instanceof Error ? error.message : "Gagal memuat shift.")).finally(() => setShiftReady(true)); }} className="min-h-11 w-full rounded-xl bg-blue-600 px-4 text-sm font-bold text-white">Coba lagi</button>
                <button type="button" onClick={() => void finishLogout()} className="min-h-11 w-full rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600">Keluar</button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Jenis Pesanan mobile sama APK: dropdown + bottom-sheet */}
      <section className="print:hidden lg:hidden px-3 pt-3">
        <button
          type="button"
          onClick={() => setChannelSheetOpen(true)}
          className="w-full rounded-xl bg-slate-200 px-3 py-[7px] text-left"
          aria-haspopup="dialog"
        >
          <span className="block text-[11px] font-extrabold text-slate-500">Jenis Pesanan</span>
          <span className="mt-[3px] flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#2563eb] text-sm">
              {CHANNEL_META[channel].emoji}
            </span>
            <span className="min-w-0 flex-1 truncate text-[15px] font-extrabold text-slate-900">
              {CHANNEL_DISPLAY_NAME[channel]}
            </span>
            <ChevronDown size={22} className="shrink-0 text-slate-900" />
          </span>
        </button>
      </section>

      {channelSheetOpen && (
        <div
          className="print:hidden fixed inset-0 z-[70] flex items-end justify-center bg-[rgba(15,23,42,0.55)] lg:hidden"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setChannelSheetOpen(false); }}
        >
          <section role="dialog" aria-modal="true" aria-label="Jenis Pesanan" className="max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-white p-5">
            <h2 className="text-xl font-extrabold text-slate-900">Jenis Pesanan</h2>
            {visibleChannels.map((cid) => {
              const selected = channel === cid;
              return (
                <button
                  key={cid}
                  type="button"
                  onClick={() => { handleChannelChange(cid); setChannelSheetOpen(false); }}
                  aria-pressed={selected}
                  className={`mt-2 flex w-full items-center gap-3 rounded-xl border p-3 text-left ${
                    selected ? "border-[#2563eb] bg-[#eff6ff]" : "border-slate-200 bg-white"
                  }`}
                >
                  <span className="text-[22px] leading-none">{CHANNEL_META[cid].emoji}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-extrabold text-slate-900">{CHANNEL_DISPLAY_NAME[cid]}</span>
                  </span>
                  {selected && <span className="text-lg font-extrabold text-[#2563eb]">✓</span>}
                </button>
              );
            })}
          </section>
        </div>
      )}

      {cashPickerOpen && (
        <div className="print:hidden fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/50 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setCashPickerOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="pos-cash-title" className="max-h-[85vh] w-full overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:max-w-lg sm:rounded-2xl">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div><h2 id="pos-cash-title" className="text-xl lg:text-lg font-extrabold lg:font-bold text-slate-900">{activeShift ? "Kas Tunai Shift" : "Kas Tunai"}</h2><p className="mt-1 text-sm text-slate-500">{activeShift ? "Akun kas tunai dikunci sampai shift ini ditutup." : "Pilih akun kas untuk pembayaran tunai."}</p></div>
              <button type="button" onClick={() => setCashPickerOpen(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Tutup"><X size={19} /></button>
            </div>
            {cashAccounts.length === 0 ? <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Belum ada akun kas/bank. Tambahkan akun melalui menu Kas &amp; Bank.</p> : <div className="space-y-2">
              {cashAccounts.filter((account) => !activeShift?.cashAccountId || account.id === activeShift.cashAccountId).map((account) => <button key={account.id} type="button" onClick={() => { setSelectedCashId(account.id); setCashPickerOpen(false); }} className={`flex min-h-16 w-full items-center justify-between gap-3 rounded-xl border p-3 text-left ${selectedCashId === account.id ? "border-blue-500 bg-blue-50 ring-1 ring-blue-500" : "border-slate-200 hover:bg-slate-50"}`}>
                <span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-800">{account.name}</span><span className="mt-1 block text-xs text-slate-500">Saldo akun</span></span>
                <span className="shrink-0 text-sm font-bold text-slate-800">{account.balance != null ? fmtIDR(account.balance) : balances?.has(account.id) ? fmtIDR(balances.get(account.id)!) : balanceFailed || balances ? "Saldo tidak tersedia" : "Memuat saldo…"}</span>
              </button>)}
            </div>}
            <button type="button" onClick={() => setCashPickerOpen(false)} className="mt-4 min-h-11 w-full rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">Selesai</button>
          </section>
        </div>
      )}

      {historyOpen && (
        <div className="print:hidden fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/50 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setHistoryOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="pos-history-title" className="flex max-h-[88vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-w-3xl sm:rounded-2xl">
            <header className="flex items-start justify-between gap-3 border-b border-slate-200 p-4 sm:p-5">
              <div><h2 id="pos-history-title" className="text-lg font-bold text-slate-900">Riwayat Penjualan POS</h2><p className="mt-1 text-xs text-slate-500">Maksimal 100 transaksi POS terbaru. Total aktif {fmtIDR(posHistory.filter((t) => !t.voided).reduce((sum, t) => sum + t.grandTotal, 0))} dari {posHistory.filter((t) => !t.voided).length} transaksi.</p></div>
              <button type="button" onClick={() => setHistoryOpen(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Tutup"><X size={19} /></button>
            </header>
            <div className="overflow-y-auto p-3 sm:p-5">
              {historyLoading ? <div className="space-y-3 p-2">{[1, 2, 3, 4].map((row) => <div key={row} className="h-14 animate-pulse rounded-xl bg-slate-100" />)}</div> : historyError ? <div role="alert" className="p-6 text-center">{historyError} <button className="font-bold text-blue-700" onClick={openPosHistory}>Coba lagi</button></div> : posHistory.length === 0 ? <div className="px-4 py-12 text-center"><ReceiptText className="mx-auto mb-3 text-slate-300" size={30} /><p className="font-semibold text-slate-700">Belum ada penjualan POS</p><p className="mt-1 text-sm text-slate-500">Transaksi dari Kasir POS akan muncul di sini.</p></div> : <div className="space-y-2">
                {posHistory.map((transaction) => <article key={transaction.id} className={`rounded-xl border p-3 ${transaction.voided ? "border-rose-200 bg-rose-50/50 opacity-80" : "border-slate-200"}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-blue-700"><span className="truncate">{transaction.transactionNo}</span>{transaction.voided && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-extrabold text-rose-700">Batal</span>}</p><p className="mt-1 truncate text-xs text-slate-500">{transaction.channelName} · {transaction.contactName}</p><p className="mt-1 text-[11px] text-slate-400">{new Date(transaction.transDate).toLocaleString("id-ID")} · Kasir {transaction.cashierName}</p></div>
                    <div className="shrink-0 text-right"><p className={`text-sm font-bold ${transaction.voided ? "text-rose-700 line-through" : "text-slate-800"}`}>{fmtIDR(transaction.grandTotal)}</p><p className="mt-1 text-[11px] text-slate-500">{transaction.paymentMethod}{transaction.cashAccountName ? ` · ${transaction.cashAccountName}` : ""}</p></div>
                  </div>
                  <p className="mt-2 border-t border-slate-100 pt-2 text-xs text-slate-600">{transaction.items.map((item) => `${item.qty}× ${item.description}`).join(", ")}</p>
                  {transaction.notes && <p className="mt-1 text-[11px] text-slate-500 italic">Catatan: {transaction.notes}</p>}
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400">{transaction.invoiceNo ? `Terkait invoice ${transaction.invoiceNo}` : ""}</span>
                    <span className="flex shrink-0 flex-wrap justify-end gap-2">
                    {/* canVoid diputuskan server; API lama tanpa canVoid tetap
                        tampilkan tombol, server void yang menolak bila tidak berhak. */}
                    {!transaction.voided && (transaction.canVoid ?? true) && (
                      <VoidTransactionButton
                        compact
                        transactionId={transaction.id}
                        transactionNo={transaction.transactionNo}
                        grandTotal={transaction.grandTotal}
                        onDone={() => setPosHistory((rows) => rows.map((row) => row.id === transaction.id ? { ...row, voided: true } : row))}
                      />
                    )}
                    {!transaction.voided && transaction.canVoid === false && transaction.reason && (
                      <span className="max-w-56 text-right text-[11px] font-semibold text-slate-400">{transaction.reason}</span>
                    )}
                    {!transaction.voided && <button
                      type="button"
                      onClick={() => {
                        setHistoryOpen(false);
                        setCheckoutSuccess({
                          invoiceNo: transaction.invoiceNo ?? transaction.transactionNo,
                          transactionNo: transaction.transactionNo,
                          recapInvoiceNo: transaction.channelId !== "offline" ? (transaction.invoiceNo ?? undefined) : undefined,
                          isOnlineRecap: transaction.channelId !== "offline",
                          channelName: transaction.channelName,
                          notes: transaction.notes ?? undefined,
                          subtotal: transaction.subtotal,
                          discountTotal: transaction.discountTotal,
                          grossTotal: transaction.subtotal,
                          commissionAmount: transaction.commissionAmount,
                          fixedFeeAmount: transaction.fixedFeeAmount,
                          deliverySubsidy: transaction.deliverySubsidy,
                          netRevenue: transaction.grandTotal,
                          grandTotal: transaction.grandTotal,
                          tenderedAmount: transaction.grandTotal,
                          changeAmount: 0,
                          items: transaction.items.map((it) => {
                            const qty = Number(it.qty) || 1;
                            const total = Number(it.lineTotal ?? 0);
                            const unitPrice = Number(it.unitPrice ?? (qty > 0 ? total / qty : total));
                            return {
                              name: it.description,
                              qty,
                              unitPrice,
                              discountRp: 0,
                              total,
                            };
                          }),
                          date: new Date(transaction.transDate).toLocaleString("id-ID"),
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      Cetak Ulang Struk
                    </button>}
                    </span>
                  </div>
                </article>)}
              </div>}
            </div>
            <footer className="border-t border-slate-200 p-3 sm:px-5"><Link prefetch={false} href="/penjualan" className="flex min-h-11 items-center justify-center rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50">Buka daftar tagihan penjualan</Link></footer>
          </section>
        </div>
      )}

      {/* Main Content: 2 Kolom (Katalog Menu + Keranjang Kasir) */}
      <div className="print:hidden flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Kolom Kiri: Katalog Menu / Produk */}
        <div className="flex-1 min-w-0 overflow-y-auto lg:p-3 lg:space-y-2">
          {/* Channel Info Banner jika channel ojol */}
          {activeChannelCfg && activeChannelCfg.commissionPct > 0 && (
            <div className="hidden lg:flex bg-blue-50 border border-blue-200 text-blue-800 text-xs px-4 py-2.5 rounded-2xl items-center justify-between">
              <span className="font-semibold">
                Mode: <strong>{CHANNEL_META[channel].name}</strong>
              </span>
              <span className="text-[11px] bg-white px-2 py-0.5 rounded-lg border border-blue-200 font-bold">Aktif</span>
            </div>
          )}

          {/* Search + Category Filter */}
          <div className="lg:flex lg:items-center lg:gap-2 lg:sticky lg:top-0 lg:z-10 lg:-mt-1 lg:pt-1 lg:pb-1 lg:bg-slate-100">
            <div className="flex gap-2 px-3 pt-3 pb-1 lg:w-[300px] lg:shrink-0 lg:p-0">
              <div className="relative flex-1">
                <Search className="hidden lg:block w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari produk atau SKU..."
                  className="w-full pl-3.5 pr-4 py-3 lg:py-2 lg:pl-10 bg-white border border-slate-200 rounded-2xl lg:rounded-xl text-sm shadow-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>
              <button
                type="button"
                onClick={() => setScanAlertOpen(true)}
                aria-label="Scan barcode"
                className="flex w-12 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-900 lg:hidden"
              >
                <ScanBarcode size={22} />
              </button>
            </div>

            {/* Category Pills */}
            <div className="flex gap-2 overflow-x-auto px-3 py-1.5 lg:min-w-0 lg:flex-1 lg:p-0 no-scrollbar">
              <button
                type="button"
                onClick={() => setSelectedCat("all")}
                className={`flex items-center gap-1.5 px-3.5 py-[7px] lg:px-4 lg:py-1.5 rounded-full text-[13px] lg:text-xs font-bold lg:font-semibold whitespace-nowrap transition ${
                  selectedCat === "all"
                    ? "bg-blue-600 text-white shadow-xs"
                    : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                }`}
              >
                <LayoutGrid size={15} className={selectedCat === "all" ? "text-white lg:hidden" : "text-[#2563eb] lg:hidden"} />
                Semua ({channelVisibleProducts.length})
              </button>
              {visibleCategories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCat(c.id)}
                  className={`flex items-center gap-1.5 px-3.5 py-[7px] lg:px-4 lg:py-1.5 rounded-full text-[13px] lg:text-xs font-bold lg:font-semibold whitespace-nowrap transition ${
                    selectedCat === c.id
                      ? "bg-blue-600 text-white shadow-xs"
                      : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <span className="text-sm leading-none lg:hidden">{categoryIcon(c.name)}</span>
                  {c.name}
                </button>
              ))}
            </div>
          </div>

          {/* Daftar menu mobile sama APK: wadah putih radius atas, baris foto 72 + Tambah/stepper.
              Selama status shift belum diketahui (gateLoading APK: loading || !shiftReady),
              area daftar memakai SkeletonList APK: 6 kartu putih radius 12, blok #dbe3ef
              radius 8, pulse opacity 0,5↔1 per 700ms. Chrome (header/cari/kategori) tetap tampil. */}
          {!shiftReady ? (
            <div className="flex flex-col gap-3 p-4 lg:hidden" aria-hidden="true">
              <style>{`@keyframes kasku-skeleton-pulse { from { opacity: 0.5; } to { opacity: 1; } }`}</style>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="flex flex-col gap-2 rounded-xl bg-white p-[14px]">
                  <div className="h-4 w-[60%] rounded-lg bg-[#dbe3ef]" style={{ animation: "kasku-skeleton-pulse 700ms ease-in-out infinite alternate" }} />
                  <div className="h-3 w-[90%] rounded-lg bg-[#dbe3ef]" style={{ animation: "kasku-skeleton-pulse 700ms ease-in-out infinite alternate" }} />
                  <div className="h-3 w-[40%] rounded-lg bg-[#dbe3ef]" style={{ animation: "kasku-skeleton-pulse 700ms ease-in-out infinite alternate" }} />
                </div>
              ))}
            </div>
          ) : (
          <div className="mx-3 mt-1.5 overflow-hidden rounded-t-2xl bg-white pb-2 lg:hidden">
            {filteredProducts.map((p) => {
              const lines = cart.filter((it) => it.product.id === p.id);
              const inCartQty = lines.reduce((sum, it) => sum + it.qty, 0);
              const priceInfo = getProductPriceInfo(p);
              const bigPrice = priceInfo.autoDiscountRp > 0 ? priceInfo.payPrice : priceInfo.price;
              return (
                <div
                  key={p.id}
                  onClick={() => addToCart(p)}
                  className="flex cursor-pointer select-none items-center gap-3 border-b border-slate-100 p-3 active:bg-slate-50"
                >
                  <div className="flex h-[72px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100">
                    {p.imageKey ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`/api/products/${p.id}/image?v=${encodeURIComponent(p.imageKey)}`} alt={p.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                    ) : (
                      <span className="px-1 text-center text-[10px] text-slate-400">Foto menu</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="line-clamp-2 text-base font-extrabold leading-tight text-slate-900">{p.name}</h3>
                    {bigPrice <= 0 ? (
                      <span className="mt-1.5 inline-flex items-center gap-1 self-start rounded-lg bg-[#ffedd5] px-2 py-1 text-xs font-bold text-[#c2410c]">
                        <AlertTriangle size={12} /> Harga belum diatur
                      </span>
                    ) : (
                      <>
                        <span className="mt-1 block text-[15px] font-extrabold text-[#2563eb]">
                          {fmtRp(bigPrice)}
                          {priceInfo.hasPromoStrike && (
                            <span className="text-[11px] font-normal text-slate-400 line-through"> {fmtRp(priceInfo.originalPrice)}</span>
                          )}
                        </span>
                        {priceInfo.autoDiscountRp > 0 && (
                          <span className="block text-[11px] text-slate-400 line-through">{fmtRp(priceInfo.price)}</span>
                        )}
                      </>
                    )}
                  </div>
                  {inCartQty === 0 ? (
                    <button
                      type="button"
                      onClick={(event) => { event.stopPropagation(); addToCart(p); }}
                      aria-label={`Tambah ${p.name}`}
                      className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#dbeafe] px-3.5 py-[9px] text-sm font-extrabold text-[#2563eb]"
                    >
                      <ShoppingCart size={16} /> Tambah
                    </button>
                  ) : (
                    <div className="flex shrink-0 items-center gap-1 rounded-full bg-[#dbeafe] p-1" onClick={(event) => event.stopPropagation()}>
                      <button
                        type="button"
                        aria-label={`Kurangi ${p.name}`}
                        onClick={() => lines[0] && updateQty(lines[0].cartKey, -1)}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-[#eff6ff] text-[#2563eb]"
                      >
                        <Minus size={18} />
                      </button>
                      <span className="min-w-6 text-center text-[15px] font-extrabold text-slate-900">{inCartQty}</span>
                      <button
                        type="button"
                        aria-label={`Tambah ${p.name}`}
                        onClick={() => (lines[0] ? incrementItem(lines[0]) : addToCart(p))}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-[#eff6ff] text-[#2563eb]"
                      >
                        <Plus size={18} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {filteredProducts.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-400">Menu / produk tidak ditemukan.</div>
            )}
          </div>
          )}

          {/* Mobile uses compact list rows; desktop keeps product cards. */}
          <div className="hidden lg:grid lg:grid-cols-4 xl:grid-cols-6 2xl:grid-cols-7 gap-2">
            {filteredProducts.map((p) => {
              const lines = cart.filter((it) => it.product.id === p.id);
              const inCartQty = lines.reduce((s, it) => s + it.qty, 0);
              const inCart = inCartQty > 0;
              const priceInfo = getProductPriceInfo(p);
              return (
                <div
                  key={p.id}
                  onClick={() => addToCart(p)}
                  className={`bg-white rounded-xl border p-2 shadow-xs flex flex-col items-stretch cursor-pointer transition active:scale-[0.98] select-none hover:border-blue-300 relative ${
                    inCart ? "border-blue-500 ring-2 ring-blue-500/20" : "border-slate-200"
                  }`}
                >
                  <div className="mb-1.5 h-16 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                    {p.imageKey ? (
                      // The private R2 object is streamed through an authenticated same-origin route.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/products/${p.id}/image?v=${encodeURIComponent(p.imageKey)}`}
                        alt={p.name}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center bg-blue-600 px-2">
                        <span className="line-clamp-3 text-center text-sm font-extrabold leading-tight text-white">
                          {p.name}
                        </span>
                      </div>
                    )}
                  </div>
                  {inCart && (
                    <span className="absolute -top-1.5 -right-1.5 z-10 bg-blue-600 text-white text-xs font-bold w-6 h-6 rounded-full flex items-center justify-center shadow-md">
                      {inCartQty}
                    </span>
                  )}
                  {priceInfo.hasPromoStrike && (
                    <span className="absolute top-1 right-1 sm:top-2 sm:right-2 bg-rose-50 text-rose-700 text-[10px] font-extrabold px-1.5 py-0.5 rounded-md border border-rose-200">
                      PROMO
                    </span>
                  )}
                  <div>
                    {p.categoryName && p.categoryName !== "Lainnya" && (
                      <span className="hidden text-[10px] font-semibold uppercase tracking-wide text-slate-400 truncate">
                        {p.categoryName}
                      </span>
                    )}
                    <h3 className="min-h-[30px] font-bold text-slate-900 text-[13px] mt-0.5 line-clamp-2 leading-tight">
                      {p.name}
                    </h3>
                  </div>
                  <div className="mt-1 flex flex-col gap-1">
                    <div className="flex min-h-5 flex-wrap items-baseline gap-x-1.5">
                      {priceInfo.payPrice <= 0 ? (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-[#ffedd5] px-1.5 py-1 text-[10px] font-bold text-[#c2410c]">
                          <AlertTriangle size={11} /> Harga belum diisi
                        </span>
                      ) : (
                      <span className="block whitespace-nowrap font-extrabold text-blue-600 text-[13px]">
                        {fmtIDR(priceInfo.autoDiscountRp > 0 ? priceInfo.payPrice : priceInfo.price)}
                      </span>
                      )}
                      {priceInfo.hasPromoStrike ? (
                        <span className="block whitespace-nowrap text-[10px] text-slate-400 line-through">
                          {fmtIDR(priceInfo.originalPrice)}
                        </span>
                      ) : priceInfo.autoDiscountRp > 0 ? (
                        <span className="block whitespace-nowrap text-[10px] text-slate-400 line-through">
                          {fmtIDR(priceInfo.price)}
                        </span>
                      ) : null}
                    </div>
                    {inCartQty === 0 ? (
                      priceInfo.payPrice > 0 && (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          addToCart(p);
                        }}
                        className="ml-auto flex shrink-0 items-center gap-1 rounded-full bg-[#dbeafe] px-2.5 py-1 text-xs font-extrabold text-[#2563eb] hover:bg-blue-100"
                        aria-label={`Tambah ${p.name}`}
                      >
                        <ShoppingCart size={14} /> Tambah
                      </button>
                      )
                    ) : (
                      <div className="ml-auto flex shrink-0 items-center gap-1 rounded-full bg-[#dbeafe] p-0.5" onClick={(event) => event.stopPropagation()}>
                        <button
                          type="button"
                          aria-label={`Kurangi ${p.name}`}
                          onClick={() => lines[0] && updateQty(lines[0].cartKey, -1)}
                          className="flex h-6 w-6 items-center justify-center rounded-full bg-[#eff6ff] text-[#2563eb]"
                        >
                          <Minus size={16} />
                        </button>
                        <span className="min-w-5 text-center text-sm font-extrabold text-slate-900">{inCartQty}</span>
                        <button
                          type="button"
                          aria-label={`Tambah ${p.name}`}
                          onClick={() => (lines[0] ? incrementItem(lines[0]) : addToCart(p))}
                          className="flex h-6 w-6 items-center justify-center rounded-full bg-[#eff6ff] text-[#2563eb]"
                        >
                          <Plus size={16} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredProducts.length === 0 && (
              <div className="col-span-full bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-400">
                Menu / produk tidak ditemukan.
              </div>
            )}
          </div>
        </div>

        {/* Kolom Kanan: Panel Keranjang & Pembayaran Kasir */}
        <section
          role={mobileCartOpen ? "dialog" : undefined}
          aria-modal={mobileCartOpen || undefined}
          aria-labelledby="pos-cart-title"
          className={`${mobileCartOpen ? "inset-0 h-[100dvh] translate-y-0 rounded-none border-0 pt-[env(safe-area-inset-top)] lg:border-l" : "inset-x-0 bottom-0 h-[min(92vh,860px)] translate-y-full rounded-t-[1.75rem] border-t lg:translate-y-0 lg:border-t-0 lg:border-l"} fixed lg:static lg:transform-none lg:inset-auto w-full lg:w-[360px] xl:w-[380px] lg:shrink-0 lg:h-full lg:min-h-0 border-slate-200 ${mobileCheckoutStep === "payment" ? "bg-[#eef2ff]" : "bg-white"} lg:bg-white lg:rounded-none flex flex-col shadow-2xl lg:shadow-lg z-[60] lg:z-40 transition-transform duration-300`}
        >
          {/* Header Tinjau/Pembayaran mobile sama APK */}
          <div className={`shrink-0 bg-[#1d4ed8] px-3 pt-3 text-white lg:hidden ${mobileCheckoutStep === "review" ? "pb-7" : "pb-3"}`}>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (mobileCheckoutStep === "payment") setMobileCheckoutStep("review");
                  else closeMobileCart();
                }}
                className="p-1.5 -ml-1.5 text-white"
                aria-label={mobileCheckoutStep === "payment" ? "Kembali ke tinjauan pesanan" : "Kembali ke daftar menu"}
              >
                <ArrowLeft size={24} />
              </button>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-xl font-extrabold leading-tight">
                  {mobileCheckoutStep === "review" ? "Tinjau Pesanan" : "Pembayaran"}
                </h2>
                <p className="mt-px truncate text-xs text-white/85">
                  Pesanan · {cartQtyTotal} item · Periksa sebelum bayar
                </p>
              </div>
            </div>
          </div>
          <div className="hidden lg:block shrink-0 border-b border-slate-200 bg-white lg:px-3.5 lg:py-2">
            {!mobileCartOpen && <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-200 lg:hidden" />}
            <div className="flex items-center justify-between gap-3 px-4 py-3 lg:p-0">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                  <ShoppingCart className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <h2 id="pos-cart-title" className="truncate text-base font-bold text-slate-900">
                    <span className="lg:hidden">{mobileCheckoutStep === "review" ? "Tinjau pesanan" : "Pembayaran"}</span>
                    <span className="hidden lg:inline">Pesanan</span>
                  </h2>
                  <p className="truncate text-xs text-slate-500">
                    <span className="lg:hidden">
                      {mobileCheckoutStep === "review"
                        ? `${cart.reduce((sum, item) => sum + item.qty, 0)} item · Periksa sebelum bayar`
                        : "Pilih metode pembayaran"}
                    </span>
                    <span className="hidden lg:inline">
                      {CHANNEL_META[channel].badge} · {cart.reduce((sum, item) => sum + item.qty, 0)} item
                    </span>
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {cart.length > 0 && (!mobileCartOpen || mobileCheckoutStep === "review") && (
                  <button
                    type="button"
                    onClick={resetOrder}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (mobileCheckoutStep === "payment") {
                      setMobileCheckoutStep("review");
                    } else {
                      closeMobileCart();
                    }
                  }}
                  className="flex min-h-10 items-center gap-1.5 rounded-xl px-2 text-slate-600 hover:bg-slate-100 hover:text-slate-800 lg:hidden"
                  aria-label={mobileCheckoutStep === "payment" ? "Kembali ke tinjauan pesanan" : "Kembali ke daftar menu"}
                >
                  <ArrowLeft className="h-5 w-5" />
                  <span className="text-xs font-semibold">{mobileCheckoutStep === "payment" ? "Pesanan" : "Menu"}</span>
                </button>
              </div>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain lg:flex lg:flex-col lg:overflow-hidden">
            {/* List item dan pembayaran dapat digulir bersama di mobile. */}
            {/* Tinjau mobile sama APK */}
            <div className={`lg:hidden ${mobileCartOpen && mobileCheckoutStep === "payment" ? "hidden" : ""}`}>
              <div className="-mt-4 rounded-t-3xl bg-white pt-4">
                <div className="mx-3 mb-1 flex items-center justify-between">
                  {cart.length > 0 ? (
                    <button type="button" onClick={resetOrder} className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-2.5 text-[15px] font-bold text-[#dc2626]">
                      <Trash2 size={18} /> Kosongkan
                    </button>
                  ) : <span />}
                  <button type="button" onClick={closeMobileCart} className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-2.5 text-[15px] font-bold text-[#2563eb]">
                    <Plus size={18} /> Tambah Menu
                  </button>
                </div>
                {cart.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 px-4 py-16 text-center">
                    <span className="text-sm text-slate-400">Keranjang masih kosong</span>
                    <span className="text-[13px] text-slate-500">Tambahkan produk dari daftar menu</span>
                  </div>
                ) : (
                  <div className="mx-3 mb-3 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                    {cart.map((it, idx) => {
                      const currentPrice = it.customPrice ?? getProductPrice(it.product);
                      const lineRaw = currentPrice * it.qty;
                      const lineDisc = Math.min(it.discountRp * it.qty, lineRaw);
                      const lineNet = lineRaw - lineDisc;
                      return (
                        <div key={it.cartKey} className={`p-3 ${idx < cart.length - 1 ? "border-b border-slate-100" : ""}`}>
                          <div className="flex items-center gap-3">
                            <div className="flex h-[72px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100">
                              {it.product.imageKey ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={`/api/products/${it.product.id}/image?v=${encodeURIComponent(it.product.imageKey)}`} alt={it.product.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                              ) : (
                                <span className="px-1 text-center text-[10px] text-slate-400">Foto menu</span>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <h3 className="line-clamp-2 text-base font-extrabold leading-tight text-slate-900">{it.product.name}</h3>
                              {it.variantsLabel && (
                                <p className="mt-0.5 text-[11px] font-bold text-[#7c3aed]">{it.variantsLabel}</p>
                              )}
                              {findHiddenVariantOptions(it.product.id, channelSettings, it.variantOptionIds, channel).length > 0 && (
                                <p className="mt-1 inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-600">
                                  <AlertTriangle size={12} /> Variasi tidak tampil di {CHANNEL_META[channel].name} — hapus baris ini
                                </p>
                              )}
                              {it.itemNote && (
                                <p className="mt-0.5 text-[11px] text-slate-500">Catatan: {it.itemNote}</p>
                              )}
                              {currentPrice <= 0 ? (
                                <span className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-[#ffedd5] px-2 py-1 text-xs font-bold text-[#c2410c]">
                                  <AlertTriangle size={12} /> Harga belum diatur
                                </span>
                              ) : (
                                <p className="mt-1 text-[15px] font-extrabold text-[#2563eb]">{fmtRp(currentPrice)}</p>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1 rounded-full bg-[#dbeafe] p-1">
                              <button type="button" aria-label={`Kurangi ${it.product.name}`} onClick={() => updateQty(it.cartKey, -1)} className="flex h-8 w-8 items-center justify-center rounded-full bg-[#eff6ff] text-[#2563eb]">
                                <Minus size={18} />
                              </button>
                              <span className="min-w-6 text-center text-[15px] font-extrabold text-slate-900">{it.qty}</span>
                              <button type="button" aria-label={`Tambah ${it.product.name}`} onClick={() => incrementItem(it)} className="flex h-8 w-8 items-center justify-center rounded-full bg-[#eff6ff] text-[#2563eb]">
                                <Plus size={18} />
                              </button>
                            </div>
                          </div>
                          <div className="mt-2 flex items-center gap-2">
                            <Tag size={16} className="shrink-0 text-slate-500" />
                            <span className="text-[13px] font-bold text-slate-500">Diskon</span>
                            <span className="flex h-9 items-center rounded-[10px] border border-slate-300 bg-white px-2">
                              <span className="mr-1 text-[13px] font-bold text-slate-400">Rp</span>
                              <input
                                type="text"
                                inputMode="numeric"
                                value={fmtRpInput(it.discountRp)}
                                onChange={(e) => updateItemDiscount(it.cartKey, parseRpInput(e.target.value))}
                                placeholder="0"
                                aria-label={`Diskon per ${it.product.unit} untuk ${it.product.name}`}
                                className="w-[72px] bg-transparent text-right text-[13px] font-bold text-slate-700 outline-none"
                              />
                            </span>
                            <span className="min-w-0 flex-1 text-right">
                              {it.discountRp > 0 && (
                                <span className="block text-[11px] text-slate-400 line-through">{fmtRp(lineRaw)}</span>
                              )}
                              <span className="text-sm font-extrabold text-slate-900">{fmtRp(lineNet)}</span>
                            </span>
                            <button type="button" aria-label={`Hapus ${it.product.name}`} onClick={() => removeItem(it.cartKey)} className="shrink-0 p-1 text-slate-500">
                              <Trash2 size={20} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Zona tengah panel Pesanan desktop: daftar item scroll sendiri,
                baris ringkas, tidak pernah tertutup kontrol pembayaran. */}
            <div className="hidden lg:block lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain lg:bg-slate-50 lg:p-2 lg:shadow-[inset_0_8px_8px_-8px_rgba(15,23,42,0.18),inset_0_-8px_8px_-8px_rgba(15,23,42,0.18)]">
            {cart.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-slate-400 text-sm">
                <ShoppingCart className="w-8 h-8 stroke-[1.5] mb-2 text-slate-300" />
                <span>Keranjang masih kosong</span>
                <span className="text-xs text-slate-400">Tambahkan produk dari daftar menu</span>
              </div>
            ) : (
            <div className="space-y-1.5">
            {cart.map((it) => {
              const currentPrice = it.customPrice ?? getProductPrice(it.product);
              const lineRaw = currentPrice * it.qty;
              const lineDisc = Math.min(it.discountRp * it.qty, lineRaw);
              const lineNet = lineRaw - lineDisc;
              return (
                <div key={it.cartKey} className="rounded-xl border border-slate-200 bg-white px-2.5 py-2">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-2 text-[13px] font-bold leading-tight text-slate-900">{it.product.name}</div>
                      {it.variantsLabel && (
                        <div className="mt-0.5 text-[11px] font-semibold leading-tight text-purple-600">{it.variantsLabel}</div>
                      )}
                      {it.itemNote && (
                        <div className="mt-0.5 text-[11px] leading-tight text-slate-500">Catatan: {it.itemNote}</div>
                      )}
                      {findHiddenVariantOptions(it.product.id, channelSettings, it.variantOptionIds, channel).length > 0 && (
                        <div className="mt-1 inline-flex items-center gap-1 rounded-md bg-rose-50 px-1.5 py-0.5 text-[11px] font-bold text-rose-600">
                          <AlertTriangle size={11} /> Variasi tidak tampil di {CHANNEL_META[channel].name} — hapus baris ini
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeItem(it.cartKey)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                      title="Hapus"
                      aria-label={`Hapus ${it.product.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="inline-flex shrink-0 items-center rounded-full bg-[#dbeafe] p-0.5">
                      <button type="button" onClick={() => updateQty(it.cartKey, -1)} aria-label={`Kurangi ${it.product.name}`}
                        className="flex h-7 w-7 items-center justify-center rounded-full bg-[#eff6ff] text-[#2563eb]">
                        <Minus size={15} />
                      </button>
                      <span className="min-w-6 text-center text-sm font-extrabold text-slate-900">{it.qty}</span>
                      <button type="button" onClick={() => incrementItem(it)} aria-label={`Tambah ${it.product.name}`}
                        className="flex h-7 w-7 items-center justify-center rounded-full bg-[#eff6ff] text-[#2563eb]">
                        <Plus size={15} />
                      </button>
                    </div>
                    <span className="min-w-0 truncate text-[11px] text-slate-400">
                      {fmtIDR(Math.max(0, currentPrice - it.discountRp))} / {it.product.unit}
                      {it.discountRp > 0 && <span className="line-through">{" · "}{fmtIDR(currentPrice)}</span>}
                      {channel !== "offline" && getProductFixedCommission(it.product.id, channel, channelSettings) > 0 && (
                        <span className="font-semibold text-rose-500"> · Pot. Tetap {fmtIDR(getProductFixedCommission(it.product.id, channel, channelSettings))}/porsi</span>
                      )}
                    </span>
                    <span className="ml-auto shrink-0 text-right">
                      {it.discountRp > 0 && (
                        <span className="block text-[10px] leading-tight text-slate-400 line-through">{fmtIDR(lineRaw)}</span>
                      )}
                      <span className="text-sm font-extrabold text-slate-900">{fmtIDR(lineNet)}</span>
                    </span>
                  </div>
                </div>
              );
            })}
            </div>
            )}
            </div>

            {/* Pembayaran mobile sama APK: kartu metode + gabungan/split */}
            <div className={`pb-3 lg:hidden ${mobileCartOpen && mobileCheckoutStep === "review" ? "hidden" : ""}`}>
              {error && (
                <p role="alert" className="px-3 pt-2 text-sm text-[#dc2626]">{error}</p>
              )}
              {channel === "offline" ? (
                <>
                  <h3 className="mx-3 mb-2 mt-4 text-base font-extrabold text-slate-900">
                    {isSplit ? "Pembayaran Gabungan" : "Metode Pembayaran"}
                  </h3>
                  {!isSplit && (
                  <div className="mx-3 flex gap-2">
                    {availableMethods.map((method) => {
                      const active = isSplit
                        ? splitLegs.some((leg) => leg.method === method)
                        : paymentMethod === method;
                      const Icon = method === "Tunai" ? Banknote : method === "QRIS" ? QrCode : method === "Transfer Bank" ? Landmark : CreditCard;
                      return (
                        <button
                          key={method}
                          type="button"
                          onClick={() => handleToggleMethod(method)}
                          aria-pressed={active}
                          className={`relative flex flex-1 flex-col items-center gap-2 rounded-2xl border px-1.5 py-3.5 ${
                            active ? "border-[#2563eb] bg-[#dbeafe]" : "border-slate-200 bg-white"
                          }`}
                        >
                          {active && (
                            <span className="absolute -right-2 -top-2 flex h-[22px] w-[22px] items-center justify-center rounded-full bg-[#2563eb] text-white">
                              <Check size={14} strokeWidth={3} />
                            </span>
                          )}
                          <Icon size={24} className="text-[#1d4ed8]" />
                          <span className="w-full truncate text-center text-[13px] font-bold text-slate-900">
                            {method === "Tunai" ? "Tunai / Cash" : method}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  )}

                  {isSplit ? (
                    <>
                      {splitLegs.map((leg) => (
                        <div key={leg.method} className="mx-3 mt-2 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setLegMethodPicker(leg.method)}
                            className="flex min-w-[108px] items-center gap-1 rounded-[10px] border border-slate-200 bg-white px-2.5 py-3 text-sm font-bold text-slate-900"
                          >
                            <span className="truncate">{leg.method}</span>
                            <ChevronDown size={16} className="shrink-0 text-slate-500" />
                          </button>
                          <span className="flex min-w-[110px] flex-1 items-center rounded-[10px] border border-slate-200 bg-white px-2.5">
                            <span className="mr-1 text-sm font-bold text-slate-400">Rp</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={fmtRpInput(leg.amount)}
                              onChange={(e) => updateLegAmount(leg.method, parseRpInput(e.target.value))}
                              placeholder="0"
                              aria-label={`Nominal ${leg.method}`}
                              className="min-w-0 flex-1 bg-transparent py-2 text-right text-sm font-bold text-slate-900 outline-none"
                            />
                          </span>
                          <button
                            type="button"
                            onClick={() => setSplitLegs(fillLegRemaining(splitLegs, leg.method, grandTotal))}
                            className="rounded-[10px] border border-[#bfdbfe] bg-[#eff6ff] px-3 py-3 text-sm font-bold text-[#1d4ed8]"
                          >
                            Sisa
                          </button>
                          {splitLegs.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Hapus kaki ${leg.method}`}
                            onClick={() => handleRemoveLeg(leg.method)}
                            className="shrink-0 p-2 text-[#dc2626]"
                          >
                            <Trash2 size={18} />
                          </button>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => setLegMethodPicker("__add__")}
                        className="mx-3 mt-2 flex w-[calc(100%-24px)] items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-[#bfdbfe] bg-white py-2.5 text-[13px] font-bold text-[#1d4ed8]"
                      >
                        <Plus size={16} className="text-[#2563eb]" />
                        Tambah metode
                      </button>
                      {(() => {
                        const remaining = splitRemaining(splitLegs, grandTotal);
                        return (
                          <div className="mx-3 mt-3 flex items-center justify-between rounded-xl bg-[#f8fafc] px-3 py-2.5">
                            <span className="text-sm text-slate-500">
                              {remaining > 0 ? "Sisa yang belum dibayar" : remaining < 0 ? "Melebihi tagihan" : "Sudah pas"}
                            </span>
                            <span className={`text-[15px] font-extrabold ${remaining !== 0 ? "text-[#dc2626]" : "text-slate-900"}`}>
                              {remaining === 0 ? "Rp 0" : fmtRp(Math.abs(remaining))}
                            </span>
                          </div>
                        );
                      })()}
                      {unmappedLegMethods.length > 0 && (
                        <p role="alert" className="mx-3 mt-2 rounded-[10px] border border-[#fcd34d] bg-[#fef3c7] p-2.5 text-[13px] text-[#92400e]">
                          {unmappedLegMethods.join(", ")} belum dipetakan. Minta owner mengaturnya di Pemetaan Pembayaran POS.
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={startSplitPayment}
                        className="mx-3 mt-2 flex w-[calc(100%-24px)] items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-[#bfdbfe] bg-white py-2.5 text-[13px] font-bold text-[#1d4ed8]"
                      >
                        <Plus size={16} className="text-[#2563eb]" />
                        Tambah metode pembayaran
                      </button>
                      {isOwner && paymentMethod === "Tunai" && (
                        <button
                          type="button"
                          onClick={() => setCashPickerOpen(true)}
                          className="mx-3 mt-2 flex w-[calc(100%-24px)] items-center justify-between rounded-xl border border-slate-200 bg-white p-3 text-left"
                        >
                          <span className="text-sm font-bold text-slate-900">Kas Tunai</span>
                          <span className="truncate text-sm font-extrabold text-slate-900">
                            {cashAccounts.find((account) => account.id === selectedCashId)?.name ?? "Pilih akun kas"}
                          </span>
                        </button>
                      )}
                      {cart.length > 0 && !selectedPaymentAccount && (
                        <p role="alert" className="mx-3 mt-2 rounded-[10px] border border-[#fcd34d] bg-[#fef3c7] p-2.5 text-[13px] text-[#92400e]">
                          {paymentMethod === "Tunai"
                            ? (isOwner ? "Belum ada akun kas tunai. Tambahkan akun kas di Kas & Bank sebelum berjualan." : "Akun kas shift belum tersedia. Buka shift dengan akun kas yang sesuai.")
                            : `Metode ${paymentMethod} belum dipetakan. Minta owner mengaturnya di Pemetaan Pembayaran POS.`}
                        </p>
                      )}
                    </>
                  )}
                </>
              ) : (
                <div className="m-3 flex items-center justify-between rounded-xl border border-[#bfdbfe] bg-[#eff6ff] p-3">
                  <span className="text-sm text-slate-900">Pembayaran {CHANNEL_META[channel].name}</span>
                  <span className="rounded-lg bg-white px-2 py-0.5 text-[11px] font-extrabold text-[#1d4ed8]">Otomatis</span>
                </div>
              )}

              {/* Diskon tambahan + subsidi ongkir + catatan */}
              <div className="mx-3 mt-3 space-y-2.5 rounded-2xl bg-white p-4">
                <div className="flex items-center gap-2.5">
                  <Tag size={20} className="shrink-0 text-[#2563eb]" />
                  <span className="flex-1 text-[15px] font-extrabold text-slate-900">Diskon Tambahan</span>
                  <span className="flex items-center rounded-[10px] border border-slate-200 bg-white px-2.5">
                    <span className="mr-1 text-sm font-bold text-slate-400">Rp</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={fmtRpInput(extraDiscountTotal)}
                      onChange={(e) => setExtraDiscountTotal(parseRpInput(e.target.value))}
                      placeholder="0"
                      aria-label="Diskon tambahan dalam rupiah"
                      className="w-24 bg-transparent py-2 text-right text-sm font-bold text-slate-900 outline-none"
                    />
                  </span>
                </div>
                {channel !== "offline" && (
                  <>
                    <div className="h-px bg-slate-100" />
                    <div className="flex items-center gap-2.5">
                      <Truck size={20} className="shrink-0 text-[#2563eb]" />
                      <span className="flex-1 text-[15px] font-extrabold text-slate-900">Subsidi Ongkir</span>
                      <span className="flex items-center rounded-[10px] border border-slate-200 bg-white px-2.5">
                        <span className="mr-1 text-sm font-bold text-slate-400">Rp</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={fmtRpInput(deliverySubsidy)}
                          onChange={(e) => setDeliverySubsidy(parseRpInput(e.target.value))}
                          placeholder="0"
                          aria-label="Subsidi ongkir dalam rupiah"
                          className="w-24 bg-transparent py-2 text-right text-sm font-bold text-slate-900 outline-none"
                        />
                      </span>
                    </div>
                  </>
                )}
                <div className="h-px bg-slate-100" />
                <div className="flex items-center gap-2.5">
                  <NotebookPen size={20} className="shrink-0 text-[#2563eb]" />
                  <span className="flex-1 text-[15px] font-extrabold text-slate-900">Catatan Pesanan</span>
                </div>
                <input
                  type="text"
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  placeholder="Mis. Meja 4 / nama pelanggan ..."
                  aria-label="Catatan pesanan"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none"
                />
              </div>

              {/* Uang diterima */}
              {channel === "offline" && cart.length > 0 && (isSplit ? splitCashLeg !== undefined : paymentMethod === "Tunai") && (
                <>
                  <h3 className="mx-3 mb-2 mt-4 text-base font-extrabold text-slate-900">
                    {isSplit ? "Uang Diterima (Tunai)" : "Uang Diterima"}
                  </h3>
                  <div className="mx-3 flex gap-2">
                    {quickCashOptions.map((amt) => {
                      const pasTarget = isSplit ? (splitCashLeg?.amount ?? 0) : grandTotal;
                      const selected = tendered === amt;
                      return (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setTendered(amt)}
                          className={`flex-1 rounded-full border py-2.5 text-sm font-bold ${
                            selected ? "border-[#2563eb] bg-[#2563eb] text-white" : "border-slate-200 bg-white text-slate-700"
                          }`}
                        >
                          {amt === pasTarget ? "Uang Pas" : fmtRp(amt)}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mx-3 mt-2 flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3">
                    <Banknote size={20} className="shrink-0 text-slate-400" />
                    <input
                      type="text"
                      inputMode="numeric"
                      value={fmtRpInput(tendered)}
                      onChange={(e) => setTendered(parseRpInput(e.target.value))}
                      placeholder="Masukkan nominal uang"
                      aria-label="Uang diterima"
                      className="min-w-0 flex-1 bg-transparent py-3 text-sm text-slate-900 outline-none"
                    />
                  </div>
                </>
              )}

              {/* Rincian online */}
              {channel !== "offline" && cart.length > 0 && (posCalcResult.commissionAmount > 0 || posCalcResult.fixedFee > 0 || posCalcResult.deliverySubsidy > 0) && (
                <div className="m-3 space-y-1 rounded-xl border border-[#fde68a] bg-[#fffbeb] p-3">
                  <div className="flex justify-between text-[13px] text-slate-500">
                    <span>Harga jual ({CHANNEL_META[channel].badge})</span>
                    <span className="font-bold text-slate-900">{fmtRp(grandTotal)}</span>
                  </div>
                  {channel === "gofood" ? (
                    <>
                      {posCalcResult.pctCommissionAmount + posCalcResult.fixedFee > 0 && (
                        <div className="flex justify-between gap-3 text-[13px] text-slate-500"><span>Reguler ({activeChannelCfg.commissionPct}% + {fmtRp(activeChannelCfg.fixedFeePerOrder)})</span><span className="shrink-0 font-bold text-slate-900">- {fmtRp(posCalcResult.pctCommissionAmount + posCalcResult.fixedFee)}</span></div>
                      )}
                      {posCalcResult.specialCommissionAmount > 0 && (
                        <div className="flex justify-between gap-3 text-[13px] text-slate-500"><span>Menu Murah (Harga Khusus)</span><span className="shrink-0 font-bold text-slate-900">- {fmtRp(posCalcResult.specialCommissionAmount)}</span></div>
                      )}
                    </>
                  ) : (
                    <>
                      {posCalcResult.commissionAmount > 0 && (
                        <div className="flex justify-between gap-3 text-[13px] text-slate-500"><span>Komisi Aplikasi ({activeChannelCfg.commissionPct}%)</span><span className="shrink-0 font-bold text-slate-900">- {fmtRp(posCalcResult.commissionAmount)}</span></div>
                      )}
                      {posCalcResult.fixedFee > 0 && (
                        <div className="flex justify-between gap-3 text-[13px] text-slate-500"><span>Biaya tetap platform</span><span className="shrink-0 font-bold text-slate-900">- {fmtRp(posCalcResult.fixedFee)}</span></div>
                      )}
                    </>
                  )}
                  {posCalcResult.deliverySubsidy > 0 && (
                    <div className="flex justify-between gap-3 text-[13px] text-slate-500">
                      <span>Diskon / subsidi ongkir</span>
                      <span className="shrink-0 font-bold text-slate-900">- {fmtRp(posCalcResult.deliverySubsidy)}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Ringkasan */}
              <div className="mx-3 mt-3 space-y-1 rounded-2xl bg-white p-4">
                <div className="flex justify-between text-sm">
                  <span className="font-semibold text-slate-700">Subtotal ({cartQtyTotal} item)</span>
                  <span className="font-extrabold text-slate-900">{fmtRp(grossSubtotal)}</span>
                </div>
                <div className="flex justify-between text-sm text-[#16a34a]">
                  <span>Diskon</span>
                  <span className="font-extrabold">- {fmtRp(totalDiscountAmount)}</span>
                </div>
                <div className="h-px bg-slate-100" />
                <div className="flex justify-between">
                  <span className="text-base font-extrabold text-slate-900">
                    {channel !== "offline" ? "Penerimaan bersih" : "Total Pembayaran"}
                  </span>
                  <span className="text-lg font-extrabold text-[#2563eb]">{fmtRp(netTotalToReceive)}</span>
                </div>
              </div>
            </div>

          </div>

          {/* Footer mobile sama APK */}
          <footer className={`shrink-0 px-4 pt-3 pb-[calc(1.75rem+env(safe-area-inset-bottom))] lg:hidden ${mobileCheckoutStep === "review" ? "border-t border-slate-200 bg-white" : "bg-[#eef2ff]"}`}>
            {mobileCheckoutStep === "review" ? (
              <>
                {totalDiscountAmount > 0 && (
                  <div className="mb-1.5 flex items-center justify-between text-[13px]">
                    <span className="text-slate-500">Total potongan</span>
                    <span className="font-bold text-slate-900">- {fmtRp(totalDiscountAmount)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[17px] font-extrabold text-slate-900">
                    {channel !== "offline" ? "Penerimaan bersih" : "Total Pembayaran"}
                  </span>
                  <span className="text-[17px] font-extrabold text-[#2563eb]">{fmtRp(netTotalToReceive)}</span>
                </div>
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => setMobileCheckoutStep("payment")}
                  className="mt-3 flex min-h-[60px] w-full items-center justify-center gap-2 rounded-2xl bg-[#2563eb] px-4 text-[15px] font-extrabold text-white"
                >
                  Lanjut ke Pembayaran <ArrowRight size={20} />
                </button>
              </>
            ) : (
              <>
                {((isSplit && splitChangeAmount > 0) ||
                  (!isSplit && channel === "offline" && paymentMethod === "Tunai" && tendered > netTotalToReceive)) && (
                  <div className="mb-2 flex items-center justify-between text-[13px]">
                    <span className="text-slate-500">Kembalian</span>
                    <span className="font-bold text-slate-900">
                      {fmtRp(isSplit ? splitChangeAmount : Math.max(0, tendered - netTotalToReceive))}
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  disabled={
                    loading ||
                    cart.length === 0 ||
                    (isSplit
                      ? !splitValid || splitAccountMissing
                      : (channel === "offline" && !selectedPaymentAccount) ||
                        (channel === "offline" && paymentMethod === "Tunai" && tendered > 0 && tendered < netTotalToReceive))
                  }
                  onClick={handleCheckout}
                  className="flex min-h-[60px] w-full items-center justify-center gap-2 rounded-2xl bg-[#2563eb] px-4 text-[15px] font-extrabold text-white"
                >
                  {loading ? (
                    <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                  ) : (
                    <>
                      <CircleCheck size={20} /> Bayar &amp; Simpan · {fmtRp(netTotalToReceive)}
                    </>
                  )}
                </button>
              </>
            )}
          </footer>

          {/* Zona kaki panel Pesanan desktop: total + tombol Bayar selalu terlihat. */}
          <footer className="hidden lg:block shrink-0 space-y-1.5 border-t border-slate-200 bg-white px-3.5 pt-2.5 pb-3 shadow-[0_-8px_20px_rgba(15,23,42,0.05)]">
            {totalDiscountAmount > 0 && (
              <div className="flex items-center justify-between text-xs font-medium text-rose-600">
                <span>Total potongan</span>
                <span>- {fmtIDR(totalDiscountAmount)}</span>
              </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-semibold text-slate-700">
                {channel !== "offline" ? "Penerimaan bersih" : "Total pembayaran"}
              </span>
              <span className="text-xl font-extrabold tracking-tight text-blue-700">{fmtIDR(netTotalToReceive)}</span>
            </div>
            <button
              type="button"
              disabled={loading || cart.length === 0}
              onClick={() => setDesktopPaymentOpen(true)}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
            >
              {`Bayar · ${fmtIDR(netTotalToReceive)}`}
            </button>
          </footer>
        </section>
            {/* Pembayaran desktop: panel yang membuka saat tombol Bayar ditekan,
                supaya daftar item tidak pernah tertutup kontrol pembayaran. */}
            {desktopPaymentOpen && (
            <div className="fixed inset-0 z-[70] hidden items-center justify-center bg-slate-950/45 p-6 lg:flex" role="dialog" aria-modal="true" aria-label="Pembayaran">
            <div className="max-h-[92vh] w-full max-w-[520px] space-y-2.5 overflow-y-auto rounded-2xl bg-white px-4 py-3.5 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold leading-tight text-slate-900">Pembayaran</h2>
                <p className="text-xs text-slate-500">{CHANNEL_META[channel].badge} · {cartQtyTotal} item</p>
              </div>
              <button type="button" onClick={() => setDesktopPaymentOpen(false)} aria-label="Tutup pembayaran"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100">
                <X size={18} />
              </button>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm lg:hidden">
              <div>
                <p className="font-semibold text-slate-800">Ringkasan pesanan</p>
                <p className="text-xs text-slate-500">{cart.reduce((sum, item) => sum + item.qty, 0)} item · {fmtIDR(netTotalToReceive)}</p>
              </div>
              <button
                type="button"
                onClick={() => setMobileCheckoutStep("review")}
                className="rounded-lg px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50"
              >
                Ubah
              </button>
            </div>
            {error && (
              <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">
                {error}
              </div>
            )}

            {/* Pilih metode saja; akun penerimaan ditentukan otomatis dari shift/pemetaan. */}
            {channel === "offline" ? (
              <div className="space-y-1.5">
                <label htmlFor="pos-payment-method" className="block text-xs font-semibold text-slate-700">
                  Metode pembayaran
                </label>
                <select
                  id="pos-payment-method"
                  value={paymentMethod}
                  onChange={(event) => setPaymentMethod(event.target.value)}
                  className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                >
                  <option value="Tunai">Tunai / Cash</option>
                  <option value="QRIS">QRIS</option>
                  <option value="Transfer Bank">Transfer Bank</option>
                  <option value="Kartu Debit">Kartu Debit</option>
                </select>
                {cart.length > 0 && !selectedPaymentAccount && (
                  <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                    {paymentMethod === "Tunai"
                      ? (isOwner ? "Belum ada akun kas tunai. Tambahkan akun kas di Kas & Bank sebelum berjualan." : "Akun kas shift belum tersedia. Buka shift dengan akun kas yang sesuai.")
                      : `Metode ${paymentMethod} belum dipetakan. Minta owner mengaturnya di Pemetaan Pembayaran POS.`}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-blue-100 bg-blue-50 px-3.5 py-3 text-sm text-blue-900">
                <span className="flex min-w-0 items-center gap-2 font-semibold">
                  <ChannelLogo channelId={channel} size={18} />
                  <span className="truncate">Pembayaran {CHANNEL_META[channel].name}</span>
                </span>
                <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-700">Otomatis</span>
              </div>
            )}

            {/* Diskon Tambahan / Voucher Kasir & Diskon Ongkir */}
            {cart.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5">
                  <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-slate-700">
                    <Tag className="h-4 w-4 shrink-0 text-blue-600" />
                    <span>Diskon tambahan</span>
                  </div>
                  <input
                    type="number"
                    min="0"
                    value={extraDiscountTotal || ""}
                    onChange={(e) => setExtraDiscountTotal(Number(e.target.value))}
                    placeholder="0"
                    aria-label="Diskon tambahan dalam rupiah"
                    className="min-h-9 w-28 rounded-lg border border-slate-300 bg-white px-3 text-right text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </div>

                {channel !== "offline" && (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
                    <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-slate-700">
                      <Tag className="h-4 w-4 shrink-0 text-amber-600" />
                      <span>Subsidi ongkir</span>
                    </div>
                    <input
                      type="number"
                      min="0"
                      value={deliverySubsidy || ""}
                      onChange={(e) => setDeliverySubsidy(Number(e.target.value))}
                      placeholder="0"
                      aria-label="Subsidi ongkir dalam rupiah"
                      className="min-h-10 w-32 rounded-lg border border-slate-300 bg-white px-3 text-right text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                    />
                  </div>
                )}

                <input
                  type="text"
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  placeholder="Catatan pesanan (mis. Meja 4 / nama pelanggan)..."
                  aria-label="Catatan pesanan"
                  className="min-h-9 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-100"
                />
              </div>
            )}

            {/* Input Uang Diterima (Hanya Jika Offline & Tunai) */}
            {channel === "offline" && paymentMethod === "Tunai" && cart.length > 0 && (
              <div className="space-y-2">
                <label htmlFor="pos-tendered" className="block text-xs font-semibold text-slate-700">
                  Uang Diterima
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {quickCashOptions.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setTendered(amt)}
                      className={`min-h-9 rounded-xl border px-1 text-[11px] font-semibold transition ${
                        tendered === amt
                          ? "border-blue-600 bg-blue-600 text-white"
                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                      }`}
                    >
                      {amt === grandTotal ? "Uang Pas" : fmtIDR(amt)}
                    </button>
                  ))}
                </div>
                <input
                  id="pos-tendered"
                  type="number"
                  min={grandTotal}
                  step="1000"
                  inputMode="numeric"
                  value={tendered || ""}
                  onChange={(e) => setTendered(Number(e.target.value))}
                  placeholder={`Minimal ${fmtIDR(grandTotal)}`}
                  className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-right text-sm font-semibold text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                />
              </div>
            )}

            {channel !== "offline" && cart.length > 0 && (posCalcResult.commissionAmount > 0 || posCalcResult.fixedFee > 0 || posCalcResult.deliverySubsidy > 0) && (
              <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Harga jual ({CHANNEL_META[channel].badge})</span>
                  <span className="font-semibold">{fmtIDR(grandTotal)}</span>
                </div>
                {channel === "gofood" ? (
                  <>
                    {posCalcResult.pctCommissionAmount + posCalcResult.fixedFee > 0 && (
                      <div className="flex justify-between gap-3 text-rose-600"><span>Reguler ({activeChannelCfg.commissionPct}% + {fmtIDR(activeChannelCfg.fixedFeePerOrder)})</span><span className="shrink-0 font-semibold">- {fmtIDR(posCalcResult.pctCommissionAmount + posCalcResult.fixedFee)}</span></div>
                    )}
                    {posCalcResult.specialCommissionAmount > 0 && (
                      <div className="flex justify-between gap-3 text-rose-600"><span>Menu Murah (Harga Khusus)</span><span className="shrink-0 font-semibold">- {fmtIDR(posCalcResult.specialCommissionAmount)}</span></div>
                    )}
                  </>
                ) : (
                  <>
                    {posCalcResult.commissionAmount > 0 && (
                      <div className="flex justify-between gap-3 text-rose-600"><span>{posCalcResult.specialCommissionAmount > 0 && posCalcResult.pctCommissionAmount > 0 ? `Komisi (${activeChannelCfg.commissionPct}%) + Pot. Khusus` : posCalcResult.specialCommissionAmount > 0 ? "Potongan Khusus Produk" : `Komisi Aplikasi (${activeChannelCfg.commissionPct}%)`}</span><span className="shrink-0 font-semibold">- {fmtIDR(posCalcResult.commissionAmount)}</span></div>
                    )}
                    {posCalcResult.fixedFee > 0 && (
                      <div className="flex justify-between gap-3 text-rose-600"><span>Biaya tetap platform</span><span className="shrink-0 font-semibold">- {fmtIDR(posCalcResult.fixedFee)}</span></div>
                    )}
                  </>
                )}
                {posCalcResult.deliverySubsidy > 0 && (
                  <div className="flex justify-between gap-3 text-rose-600">
                    <span>Diskon / subsidi ongkir</span>
                    <span className="shrink-0 font-semibold">- {fmtIDR(posCalcResult.deliverySubsidy)}</span>
                  </div>
                )}
              </div>
            )}
            <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
              {totalDiscountAmount > 0 && (
                <div className="flex items-center justify-between text-xs font-medium text-rose-600">
                  <span>Total potongan</span>
                  <span>- {fmtIDR(totalDiscountAmount)}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-slate-700">
                  {channel !== "offline" ? "Penerimaan bersih" : "Total pembayaran"}
                </span>
                <span className="text-xl font-extrabold tracking-tight text-blue-700">{fmtIDR(netTotalToReceive)}</span>
              </div>
              {channel === "offline" && paymentMethod === "Tunai" && tendered > netTotalToReceive && (
                <div className="flex items-center justify-between text-sm font-semibold text-emerald-700">
                  <span>Kembalian</span>
                  <span>{fmtIDR(Math.max(0, tendered - netTotalToReceive))}</span>
                </div>
              )}
              <button
                type="button"
                disabled={loading || cart.length === 0 || (channel === "offline" && !selectedPaymentAccount) || (channel === "offline" && paymentMethod === "Tunai" && tendered > 0 && tendered < netTotalToReceive)}
                onClick={handleCheckout}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
              >
                {loading ? "Memproses pembayaran…" : `Bayar & Simpan · ${fmtIDR(netTotalToReceive)}`}
              </button>
              <button
                type="button"
                onClick={() => setDesktopPaymentOpen(false)}
                className="flex min-h-10 w-full items-center justify-center rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                Kembali ke pesanan
              </button>
            </div>
            </div>
            </div>
            )}
      </div>

      {/* Bar keranjang melayang mobile sama APK: kosong bulat kecil di
          kanan, ada isi memanjang (satu elemen supaya transisi jalan). */}
      {!mobileCartOpen && (
        <div className="print:hidden lg:hidden fixed inset-x-3 z-30 bottom-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <button
            type="button"
            disabled={cart.length === 0}
            onClick={openMobileCart}
            aria-label={cart.length === 0 ? "Keranjang kosong" : `Lihat pesanan, ${cartQtyTotal} item, total ${fmtRp(netTotalToReceive)}`}
            className={`ml-auto flex origin-bottom-right items-center overflow-hidden bg-[#2563eb] shadow-lg transition-[width,min-height,border-radius,transform,padding] duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${cart.length === 0 ? "min-h-[58px] w-16 scale-[0.92] justify-center rounded-[29px] px-2.5 py-2" : "min-h-16 w-full scale-100 justify-between gap-2 rounded-2xl px-3.5 py-3 text-left"}`}
          >
            {cart.length === 0 ? (
              <span className="relative flex h-10 w-10 items-center justify-center">
                <ShoppingCart size={22} className="text-white" />
                <span className="absolute right-0 top-0 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-white px-[3px] text-[10px] font-extrabold text-[#2563eb]">0</span>
              </span>
            ) : (
              <>
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="relative p-0.5">
                    <ShoppingCart size={22} className="text-white" />
                    <span className="absolute -right-2 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-[#2563eb] bg-[#ef4444] px-1 text-[11px] font-extrabold text-white">
                      {cartQtyTotal}
                    </span>
                  </span>
                  <span className="text-[15px] font-extrabold text-white">{cartQtyTotal} item</span>
                  <span className="h-7 w-px bg-white/40" />
                  <span className="min-w-0">
                    <span className="block text-[11px] text-white/85">Total</span>
                    <span className="block truncate text-base font-extrabold text-white">{fmtRp(netTotalToReceive)}</span>
                  </span>
                </span>
                <span className="shrink-0 rounded-xl bg-white px-3.5 py-3 text-sm font-extrabold text-[#2563eb]">
                  Lihat Pesanan →
                </span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Sheet pilih metode kaki split */}
      {legMethodPicker && splitLegs && (
        <div className="print:hidden fixed inset-0 z-[80] flex items-end justify-center bg-[rgba(15,23,42,0.55)] lg:hidden">
          <section role="dialog" aria-modal="true" aria-label="Pilih Metode" className="max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-white p-5">
            <h2 className="text-xl font-extrabold text-slate-900">Pilih Metode</h2>
            {availableMethods.map((method) => {
              const adding = legMethodPicker === "__add__";
              const usedByOther = splitLegs.some((leg) => leg.method === method && (adding || leg.method !== legMethodPicker));
              return (
                <button
                  key={method}
                  type="button"
                  disabled={usedByOther}
                  onClick={() => {
                    if (adding) {
                      setSplitLegs(addPayLeg(splitLegs, method));
                      setLegMethodPicker(null);
                    } else {
                      changeLegMethod(legMethodPicker, method);
                    }
                  }}
                  className={`my-1 flex w-full items-center justify-between rounded-xl border border-slate-200 p-3 text-left ${usedByOther ? "opacity-40" : ""}`}
                >
                  <span className="text-sm font-bold text-slate-900">{method === "Tunai" ? "Tunai / Cash" : method}</span>
                  {usedByOther && <span className="text-sm font-extrabold text-slate-900">Sudah dipakai</span>}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setLegMethodPicker(null)}
              className="mt-3 w-full rounded-xl bg-[#2563eb] py-3.5 text-[15px] font-extrabold text-white"
            >
              Batal
            </button>
          </section>
        </div>
      )}

      {/* Alert scan barcode sama APK */}
      {scanAlertOpen && (
        <div className="print:hidden fixed inset-0 z-[80] flex items-center justify-center bg-[rgba(15,23,42,0.55)] p-6 lg:hidden">
          <section role="alertdialog" aria-modal="true" aria-label="Scan Barcode" className="w-full max-w-sm rounded-2xl bg-white p-5">
            <h2 className="text-lg font-extrabold text-slate-900">Scan Barcode</h2>
            <p className="mt-2 text-sm text-slate-600">
              Fitur scan barcode belum tersedia di versi ini. Ketik nama produk atau SKU untuk mencari.
            </p>
            <button
              type="button"
              onClick={() => setScanAlertOpen(false)}
              className="mt-4 w-full rounded-xl bg-[#2563eb] py-3 text-[15px] font-extrabold text-white"
            >
              OK
            </button>
          </section>
        </div>
      )}

      {/* Modal Tambahkan Menu: satu popup untuk mobile + desktop (desktop di tengah, lebih lebar) */}
      {variantModalProduct && (() => {
        const groups = getProductVariantGroups(variantModalProduct.id, channelSettings, channel);
        const priceInfo = getProductPriceInfo(variantModalProduct);
        const chosenExtraPrice = groups.reduce((sum, g) => {
          const selIds = variantSelections[g.id] ?? [];
          return sum + g.options.filter((o) => selIds.includes(o.id)).reduce((acc, o) => acc + (o.extraPrice || 0), 0);
        }, 0);
        const unitPayPrice = priceInfo.payPrice + chosenExtraPrice;
        const strikePrice = priceInfo.autoDiscountRp > 0
          ? priceInfo.price + chosenExtraPrice
          : priceInfo.hasPromoStrike
            ? priceInfo.originalPrice + chosenExtraPrice
            : 0;
        const toggleOption = (g: (typeof groups)[number], optId: string, sel: boolean) => {
          setVariantError("");
          setVariantSelections((prev) => {
            const curr = prev[g.id] ?? [];
            if (g.selectionType === "single") {
              return { ...prev, [g.id]: sel ? [] : [optId] };
            }
            return {
              ...prev,
              [g.id]: sel ? curr.filter((id) => id !== optId) : [...curr, optId],
            };
          });
        };
        return (
          <>
          <div
            className="print:hidden fixed inset-0 z-50 flex items-end justify-center bg-[rgba(15,23,42,0.55)] lg:items-center lg:p-6"
            onMouseDown={(event) => { if (event.target === event.currentTarget) setVariantModalProduct(null); }}
          >
            <div className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[20px] bg-white shadow-2xl lg:max-w-[520px] lg:rounded-[20px]">
              <div className="relative shrink-0 px-4 py-4">
                <h3 className="text-center text-[17px] font-extrabold text-slate-900">Tambahkan Menu</h3>
                <button
                  type="button"
                  aria-label="Tutup"
                  onClick={() => setVariantModalProduct(null)}
                  className="absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center text-slate-700"
                >
                  <X size={22} />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <div className="flex items-center gap-3 px-4 pb-4">
                  <div className="flex h-[72px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100">
                    {variantModalProduct.imageKey ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`/api/products/${variantModalProduct.id}/image?v=${encodeURIComponent(variantModalProduct.imageKey)}`} alt={variantModalProduct.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                    ) : (
                      <span className="px-1 text-center text-[10px] text-slate-400">Foto menu</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h4 className="line-clamp-2 text-base font-extrabold leading-tight text-slate-900">{variantModalProduct.name}</h4>
                    <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2">
                      <span className="text-[17px] font-extrabold text-[#1d4ed8]">{fmtRpCompact(unitPayPrice)}</span>
                      {strikePrice > unitPayPrice && (
                        <span className="text-[13px] text-slate-400 line-through">{fmtRpCompact(strikePrice)}</span>
                      )}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <button
                      type="button"
                      aria-label="Kurangi jumlah"
                      disabled={variantQty <= 1}
                      onClick={() => setVariantQty((q) => Math.max(1, q - 1))}
                      className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-300 text-slate-600 disabled:opacity-40"
                    >
                      <Minus size={18} />
                    </button>
                    <span className="min-w-5 text-center text-[15px] font-extrabold text-slate-900">{variantQty}</span>
                    <button
                      type="button"
                      aria-label="Tambah jumlah"
                      onClick={() => setVariantQty((q) => q + 1)}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1d4ed8] text-white"
                    >
                      <Plus size={18} />
                    </button>
                  </div>
                </div>
                {groups.map((g) => (
                  <div key={g.id}>
                    <div className="flex items-center justify-between bg-[#f5f5f5] px-4 py-2.5">
                      <span className="text-[15px] font-bold text-slate-800">
                        {g.name} ({g.selectionType === "single" ? "Pilih 1" : "Bisa lebih"})
                      </span>
                    </div>
                    <div>
                      {g.options.map((opt) => {
                        const sel = (variantSelections[g.id] ?? []).includes(opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={sel}
                            onClick={() => toggleOption(g, opt.id, sel)}
                            className="flex w-full items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 text-left active:bg-slate-50"
                          >
                            <span className="min-w-0">
                              <span className="block text-[15px] text-slate-800">{opt.name}</span>
                              <span className="mt-0.5 block text-[13px] text-slate-500">{fmtRpCompact(opt.extraPrice || 0)}</span>
                            </span>
                            <span className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[4px] border ${sel ? "border-[#1d4ed8] bg-[#1d4ed8] text-white" : "border-slate-300 bg-white text-transparent"}`}>
                              <Check size={16} strokeWidth={3} />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                <label className="flex items-center gap-3 px-4 py-4">
                  <NotebookPen size={20} className="shrink-0 text-slate-500" />
                  <input
                    type="text"
                    value={variantNote}
                    maxLength={200}
                    onChange={(e) => setVariantNote(e.target.value)}
                    placeholder="Catatan untuk Restoran"
                    aria-label="Catatan untuk Restoran"
                    className="min-w-0 flex-1 bg-transparent text-[15px] text-slate-800 outline-none placeholder:text-slate-400"
                  />
                </label>
                {variantError && (
                  <p role="alert" className="mx-4 mb-3 rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                    {variantError}
                  </p>
                )}
              </div>
              <div className="shrink-0 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3">
                <button
                  type="button"
                  onClick={() => confirmAddWithVariants({ qty: variantQty, note: variantNote })}
                  className="w-full rounded-xl bg-[#1d4ed8] py-3.5 text-[15px] font-extrabold text-white active:bg-[#1e40af]"
                >
                  Masukkan ke Keranjang - {fmtRpCompact(unitPayPrice * variantQty)}
                </button>
              </div>
            </div>
          </div>
          </>
        );
      })()}

      {/* Layar sukses mobile sama APK */}
      {checkoutSuccess && (
        <div className="print:hidden fixed inset-0 z-[100] flex flex-col bg-[#eef2ff] lg:hidden">
          <div className="min-h-0 flex-1 overflow-y-auto pb-3">
            <div className="relative mx-auto mt-6 mb-3 flex h-[76px] w-[76px] items-center justify-center">
              <span className="absolute left-[32%] top-2 h-1 w-2.5 rotate-[30deg] rounded-sm bg-[#facc15]" />
              <span className="absolute right-[30%] top-0.5 h-2 w-2 rounded-full bg-[#f472b6]" />
              <span className="absolute right-[24%] top-[22px] h-1 w-2.5 -rotate-[30deg] rounded-sm bg-[#60a5fa]" />
              <span className="absolute left-[26%] top-[30px] h-2 w-2 rounded-full bg-[#4ade80]" />
              <span className="absolute bottom-1.5 right-[32%] h-1.5 w-1.5 rounded-full bg-[#fbbf24]" />
              <span className="absolute bottom-3 left-[30%] h-1 w-2.5 rotate-45 rounded-sm bg-[#c084fc]" />
              <span className="flex h-[76px] w-[76px] items-center justify-center rounded-full bg-[#22c55e] text-white">
                <Check size={40} strokeWidth={3} />
              </span>
            </div>
            <h3 className="text-center text-[22px] font-extrabold text-slate-900">Transaksi Berhasil!</h3>
            <p className="mt-1 text-center text-sm text-slate-500">Pesanan telah dicatat</p>

            {/* Kartu toko */}
            <div className="mx-3 mt-3 rounded-2xl bg-white p-4">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#eff6ff] text-[#2563eb]">
                  <Store size={22} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-extrabold text-slate-900">{company.name}</span>
                  <span className="block truncate text-[13px] text-slate-500">{company.address || "Jl. Raya No. 1"}</span>
                </span>
              </div>
              <div className="my-3 border-t border-dashed border-slate-200" />
              <div className="flex items-start justify-between gap-2">
                <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#eff6ff] px-2.5 py-1.5 text-[13px] font-extrabold text-[#1d4ed8]">
                  {checkoutSuccess.channelName === "Offline / Dine In" ? <UtensilsCrossed size={14} /> : <Bike size={14} />}
                  {checkoutSuccess.channelName === "Offline / Dine In" ? "Take Away" : checkoutSuccess.channelName}
                </span>
                <span className="min-w-0 text-right">
                  <span className="block truncate text-[13px] font-extrabold text-slate-900">
                    {checkoutSuccess.transactionNo} | {checkoutSuccess.invoiceNo}
                  </span>
                  <span className="block text-[13px] text-slate-500">
                      {checkoutSuccess.dateRaw
                        ? new Date(checkoutSuccess.dateRaw).toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }).replace(" pukul", ",")
                        : checkoutSuccess.date}
                    </span>
                </span>
              </div>
              {checkoutSuccess.notes && (
                <p className="mt-2 text-[13px] text-slate-500">Catatan: {checkoutSuccess.notes}</p>
              )}
            </div>

            {/* Kartu total */}
            <div className="mx-3 mt-3 flex items-center gap-3 overflow-hidden rounded-2xl bg-[#dbeafe] p-4">
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-extrabold text-slate-900">Total Pembayaran</span>
                <span className="mt-1 block truncate text-[32px] font-extrabold leading-none text-[#1d4ed8]">
                  {fmtRp(checkoutSuccess.grandTotal)}
                </span>
              </span>
              <ReceiptText size={64} className="shrink-0 text-[#bfdbfe]" />
            </div>

            {/* Kartu bayar */}
            <div className="mx-3 mt-3 rounded-2xl bg-white p-4">
              {checkoutSuccess.isOnlineRecap ? (
                <p className="rounded-[10px] border border-[#fcd34d] bg-[#fef3c7] p-2.5 text-[13px] text-[#92400e]">
                  Masuk Tagihan {checkoutSuccess.channelName} ({checkoutSuccess.recapInvoiceNo}) • Status: Belum Terbayar
                </p>
              ) : checkoutSuccess.payments && checkoutSuccess.payments.length > 1 ? (
                <>
                  {checkoutSuccess.payments.map((leg) => (
                    <div key={leg.method} className="flex items-center gap-2.5 py-1">
                      <Wallet size={20} className="shrink-0 text-slate-500" />
                      <span className="flex-1 text-sm text-slate-900">{leg.method}</span>
                      <span className="text-[15px] font-extrabold text-slate-900">{fmtRp(leg.amount)}</span>
                    </div>
                  ))}
                  <div className="my-3 h-px bg-slate-100" />
                  <div className="flex items-center gap-2.5">
                    <ArrowLeftRight size={20} className="shrink-0 text-slate-500" />
                    <span className="flex-1 text-sm text-slate-900">Kembalian</span>
                    <span className="text-[15px] font-extrabold text-slate-900">{fmtRp(checkoutSuccess.changeAmount)}</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2.5">
                    <Wallet size={20} className="shrink-0 text-slate-500" />
                    <span className="flex-1 text-sm text-slate-900">Bayar ({checkoutSuccess.paymentMethod ?? "Tunai"})</span>
                    <span className="text-[15px] font-extrabold text-slate-900">{fmtRp(checkoutSuccess.tenderedAmount)}</span>
                  </div>
                  <div className="my-3 h-px bg-slate-100" />
                  <div className="flex items-center gap-2.5">
                    <ArrowLeftRight size={20} className="shrink-0 text-slate-500" />
                    <span className="flex-1 text-sm text-slate-900">Kembalian</span>
                    <span className="text-[15px] font-extrabold text-slate-900">{fmtRp(checkoutSuccess.changeAmount)}</span>
                  </div>
                </>
              )}
            </div>

            {/* Kartu detail */}
            <div className="mx-3 mt-3 rounded-2xl bg-white p-4">
              <button
                type="button"
                onClick={() => setSuccessDetailOpen((open) => !open)}
                className="flex w-full items-center gap-2 text-left"
                aria-expanded={successDetailOpen}
              >
                <Layers size={20} className="shrink-0 text-[#2563eb]" />
                <span className="flex-1 text-[15px] font-extrabold text-slate-900">
                  Detail Pesanan ({checkoutSuccess.items.length} item)
                </span>
                {successDetailOpen ? <ChevronUp size={20} className="text-[#2563eb]" /> : <ChevronDown size={20} className="text-[#2563eb]" />}
              </button>
              {successDetailOpen && (
                <>
                  {(successShowAllItems ? checkoutSuccess.items : checkoutSuccess.items.slice(0, 5)).map((it, idx) => (
                    <div key={idx} className="mt-3 flex items-center gap-3">
                      <span className="flex h-[72px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100">
                        {it.imageKey && it.productId ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={`/api/products/${it.productId}/image?v=${encodeURIComponent(it.imageKey)}`} alt={it.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                        ) : (
                          <span className="px-1 text-center text-[10px] text-slate-400">Foto menu</span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-[15px] font-extrabold leading-tight text-slate-900">{it.name}</span>
                        <span className="mt-0.5 block text-[13px] text-slate-500">
                          {it.qty} × {fmtRp(it.unitPrice)}
                          {it.discountRp > 0 ? ` (Disc -${fmtRp(it.discountRp)})` : ""}
                        </span>
                        {it.note && (
                          <span className="mt-0.5 block text-[12px] text-slate-500">Catatan: {it.note}</span>
                        )}
                      </span>
                      <span className="shrink-0 text-[15px] font-extrabold text-slate-900">{fmtRp(it.total)}</span>
                    </div>
                  ))}
                  {checkoutSuccess.items.length > 5 && (
                    <button
                      type="button"
                      onClick={() => setSuccessShowAllItems((show) => !show)}
                      className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#eff6ff] py-3 text-sm font-extrabold text-[#1d4ed8]"
                    >
                      {successShowAllItems ? "Sembunyikan Item" : `Lihat Semua Item (${checkoutSuccess.items.length})`}
                      {successShowAllItems ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
          <div className="flex shrink-0 gap-3 px-3 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <button
              type="button"
              onClick={() => window.print()}
              className="flex min-h-14 flex-1 items-center justify-center gap-2 rounded-xl border-[1.5px] border-[#2563eb] bg-white text-[15px] font-extrabold text-[#2563eb]"
            >
              <Printer size={20} /> Cetak Struk
            </button>
            <button
              type="button"
              onClick={() => {
                setCheckoutSuccess(null);
                closeMobileCart();
                setMobileCheckoutStep("review");
              }}
              className="flex min-h-14 flex-1 items-center justify-center gap-2 rounded-xl bg-[#2563eb] text-[15px] font-extrabold text-white"
            >
              <Plus size={20} /> Transaksi Baru
            </button>
          </div>
        </div>
      )}

      {/* Modal Sukses & Cetak Struk desktop */}
      {checkoutSuccess && (
        <div className="fixed inset-0 z-[100] hidden lg:flex items-center justify-center bg-black/50 p-4 print:static print:block print:bg-transparent print:p-0">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 space-y-4 shadow-2xl print:max-w-none print:rounded-none print:p-0 print:shadow-none">
            <div className="text-center space-y-1 print:hidden">
              <div className="w-12 h-12 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-2">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">Transaksi Berhasil!</h3>
              <p className="text-xs text-slate-500 font-mono">{checkoutSuccess.transactionNo}</p>
              <p className="text-[11px] text-slate-400">Invoice: {checkoutSuccess.invoiceNo}</p>
            </div>

            {/* Tampilan Struk Kasir */}
            <div className="bg-slate-50 rounded-2xl p-4 border border-dashed border-slate-300 text-xs space-y-2 font-mono print:bg-white print:border-none print:rounded-none print:p-2 print:mx-auto print:max-w-[80mm]">
              <div className="text-center pb-2 border-b border-slate-200">
                <div className="font-bold text-sm">{company.name}</div>
                <div>{company.address || "Jl. Raya No. 1"}</div>
                <div className="mt-1 text-[11px] text-blue-600 font-bold uppercase tracking-wider print:text-black">
                  [{checkoutSuccess.channelName}]
                </div>
                <div className="text-[10px] text-slate-400 print:text-slate-600">{checkoutSuccess.transactionNo} · {checkoutSuccess.date}</div>
                {checkoutSuccess.notes && (
                  <div className="mt-1 text-[10px] text-slate-600">Catatan: {checkoutSuccess.notes}</div>
                )}
              </div>

              <div className="divide-y divide-slate-100 py-1">
                {checkoutSuccess.items.map((it, idx) => (
                  <div key={idx} className="py-1">
                    <div className="flex justify-between">
                      <span>{it.name}</span>
                      <span>{fmtIDR(it.total)}</span>
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {it.qty} x {fmtIDR(it.unitPrice)}
                      {it.discountRp > 0 ? ` (Disc -${fmtIDR(it.discountRp)}/pcs)` : ""}
                    </div>
                    {it.note && (
                      <div className="text-[10px] text-slate-600">Catatan: {it.note}</div>
                    )}
                  </div>
                ))}
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-1">
                {checkoutSuccess.discountTotal > 0 && (
                  <div className="flex justify-between text-rose-600">
                    <span>Diskon</span>
                    <span>- {fmtIDR(checkoutSuccess.discountTotal)}</span>
                  </div>
                )}
                {checkoutSuccess.commissionAmount > 0 && (
                  <div className="flex justify-between text-rose-600">
                    <span>Komisi Platform</span>
                    <span>- {fmtIDR(checkoutSuccess.commissionAmount)}</span>
                  </div>
                )}
                {checkoutSuccess.fixedFeeAmount > 0 && (
                  <div className="flex justify-between text-rose-600">
                    <span>Biaya Tetap</span>
                    <span>- {fmtIDR(checkoutSuccess.fixedFeeAmount)}</span>
                  </div>
                )}
                {checkoutSuccess.deliverySubsidy > 0 && (
                  <div className="flex justify-between text-rose-600">
                    <span>Subsidi Ongkir</span>
                    <span>- {fmtIDR(checkoutSuccess.deliverySubsidy)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-sm">
                  <span>{checkoutSuccess.commissionAmount > 0 || checkoutSuccess.fixedFeeAmount > 0 ? "Penerimaan Bersih" : "Total"}</span>
                  <span>{fmtIDR(checkoutSuccess.grandTotal)}</span>
                </div>
                {checkoutSuccess.isOnlineRecap ? (
                  <div className="pt-1.5 mt-1.5 border-t border-slate-200 text-[11px] text-amber-700 font-semibold text-center">
                    Masuk Tagihan {checkoutSuccess.channelName} ({checkoutSuccess.recapInvoiceNo}) • Status: Belum Terbayar
                  </div>
                ) : (
                  <>
                    <div className="flex justify-between text-slate-500">
                      <span>Bayar</span>
                      <span>{fmtIDR(checkoutSuccess.tenderedAmount)}</span>
                    </div>
                    <div className="flex justify-between font-bold text-emerald-600">
                      <span>Kembalian</span>
                      <span>{fmtIDR(checkoutSuccess.changeAmount)}</span>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="flex gap-2 pt-2 print:hidden">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 py-2.5 px-3 rounded-xl border border-slate-300 text-slate-700 font-semibold text-xs flex items-center justify-center gap-1.5 hover:bg-slate-50"
              >
                <Printer className="w-4 h-4" />
                Cetak Struk
              </button>
              <button
                type="button"
                onClick={() => {
                  setCheckoutSuccess(null);
                  closeMobileCart();
                  setMobileCheckoutStep("review");
                }}
                className="flex-1 py-2.5 px-3 rounded-xl bg-blue-600 text-white font-semibold text-xs hover:bg-blue-700"
              >
                Transaksi Baru
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </SelfOrderProvider>
  );
}
