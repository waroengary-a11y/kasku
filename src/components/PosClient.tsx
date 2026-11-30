"use client";

import { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRightLeft,
  Banknote,
  BarChart3,
  BookOpen,
  Boxes,
  Building2,
  CheckCircle2,
  ChefHat,
  CreditCard,
  History,
  Home,
  LogOut,
  Menu,
  Minus,
  NotebookText,
  Package,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Tag,
  ReceiptText,
  UserCheck,
  Users,
  Wallet,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";

import {
  ChannelSettingsPayload, DEFAULT_CHANNEL_SETTINGS, ChannelId,
  CHANNEL_META, CHANNEL_IDS, getProductPriceForChannel,
  getProductFixedCommission, calculateCartNetRevenue, DEFAULT_SCHEMES,
  getProductVariantGroups,
} from "@/lib/channel-settings";
import { ChannelLogo } from "@/components/ChannelLogo";
import { hasPagePermission, type PagePermission } from "@/lib/permissions";

const mobileEmployeeMenus: {
  label: string;
  href: string;
  permission: PagePermission;
  Icon: LucideIcon;
}[] = [
  { label: "Beranda", href: "/", permission: "dashboard", Icon: Home },
  { label: "Penjualan", href: "/penjualan", permission: "sales", Icon: ShoppingBag },
  { label: "Pembelian", href: "/pembelian", permission: "purchases", Icon: ShoppingCart },
  { label: "Kasir POS", href: "/kasir", permission: "pos", Icon: ReceiptText },
  { label: "Kehadiran", href: "/kehadiran", permission: "attendance", Icon: UserCheck },
  { label: "Penggajian", href: "/penggajian", permission: "payroll", Icon: Banknote },
  { label: "Riwayat Shift", href: "/riwayat-shift", permission: "shifts", Icon: History },
  { label: "Biaya", href: "/biaya", permission: "expenses", Icon: Wallet },
  { label: "Produk", href: "/produk", permission: "products", Icon: Package },
  { label: "Inventori", href: "/inventori", permission: "inventory", Icon: Boxes },
  { label: "Resep Menu", href: "/resep", permission: "recipes", Icon: ChefHat },
  { label: "Konversi Satuan", href: "/konversi", permission: "conversions", Icon: ArrowRightLeft },
  { label: "Kontak", href: "/kontak", permission: "contacts", Icon: Users },
  { label: "Kas & Bank", href: "/kas-bank", permission: "cashBank", Icon: CreditCard },
  { label: "Akun", href: "/akun", permission: "accounts", Icon: BookOpen },
  { label: "Jurnal Umum", href: "/jurnal", permission: "journals", Icon: NotebookText },
  { label: "Laporan", href: "/laporan", permission: "reports", Icon: BarChart3 },
  { label: "Pengaturan", href: "/pengaturan", permission: "settings", Icon: Settings },
  { label: "Pemetaan Pembayaran", href: "/pengaturan/pemetaan-pembayaran", permission: "paymentMapping", Icon: CreditCard },
  { label: "Pengaturan Promo", href: "/pengaturan/promo", permission: "channelSettings", Icon: Tag },
  { label: "Daftar Perusahaan", href: "/perusahaan", permission: "companies", Icon: Building2 },
];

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
}

interface CashAccount {
  id: string;
  name: string;
  balance: number;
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

export function PosClient({
  company,
  products,
  categories,
  cashAccounts,
  initialChannelSettings,
  allowedSalesChannels,
  isOwner,
  employeePermissions,
  cashierId,
}: {
  company: { name: string; address: string | null; phone: string | null };
  products: ProductItem[];
  categories: { id: string; name: string }[];
  cashAccounts: CashAccount[];
  initialChannelSettings?: ChannelSettingsPayload;
  allowedSalesChannels?: ChannelId[];
  isOwner: boolean;
  employeePermissions: string | null;
  cashierId: string;
}) {
  const router = useRouter();
  const channelSettings = initialChannelSettings ?? DEFAULT_CHANNEL_SETTINGS;
  const visibleChannels = CHANNEL_IDS.filter((channelId) => !allowedSalesChannels || allowedSalesChannels.includes(channelId));
  const permittedMobileMenus = mobileEmployeeMenus.filter(
    (item) => isOwner || hasPagePermission(employeePermissions, item.permission),
  );

  const [channel, setChannel] = useState<ChannelId>(visibleChannels[0] ?? "offline");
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
  const [cashPickerOpen, setCashPickerOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [posHistory, setPosHistory] = useState<Array<{ id: string; transactionNo: string; invoiceNo: string | null; transDate: string; grandTotal: number; channelName: string; cashierName: string; contactName: string; paymentMethod: string; cashAccountName: string | null; items: { description: string; qty: number }[] }>>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  async function openPosHistory() {
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const response = await fetch("/api/pos/history");
      const data = await response.json();
      if (response.ok) setPosHistory(data.transactions ?? []);
    } finally {
      setHistoryLoading(false);
    }
  }
  const [extraDiscountTotal, setExtraDiscountTotal] = useState<number>(0);
  const [deliverySubsidy, setDeliverySubsidy] = useState<number>(0);
  const [tendered, setTendered] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [variantModalProduct, setVariantModalProduct] = useState<ProductItem | null>(null);
  const [variantSelections, setVariantSelections] = useState<Record<string, string[]>>({});
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [shiftReady, setShiftReady] = useState(false);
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
    items: { name: string; qty: number; unitPrice: number; discountRp: number; total: number }[];
    date: string;
  } | null>(null);

  async function handleLogout() {
    setMobileMenuOpen(false);
    if (activeShift && activeShift.cashierId === cashierId && !shiftBlocked) {
      await beginCloseShift(true);
      return;
    }
    await finishLogout();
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

  async function refreshShift() {
    const response = await fetch("/api/pos/shift", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Status shift tidak dapat dimuat.");
    const currentShift = (data.activeShift ?? null) as ActiveCashierShift | null;
    setActiveShift(currentShift);
    setShiftBlocked(Boolean(data.blocked));
    if (currentShift?.cashAccountId && currentShift.cashierId === cashierId) {
      setSelectedCashId(currentShift.cashAccountId);
    }
    return { currentShift, blocked: Boolean(data.blocked), canClose: Boolean(data.canClose) };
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
        else setShiftMode("open");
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
    const amount = Number(openingCash);
    if (!openingCashAccountId || openingCash === "" || !Number.isFinite(amount) || amount < 0) {
      setShiftError("Pilih akun Kas Tunai dan masukkan modal awal yang valid.");
      return;
    }
    setShiftBusy(true);
    setShiftError("");
    try {
      const response = await fetch("/api/pos/shift", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "open", cashAccountId: openingCashAccountId, openingCash: amount }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Shift tidak dapat dibuka.");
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
      const response = await fetch("/api/pos/shift", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "close", shiftId: activeShift.id, closingCash: amount }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Shift tidak dapat ditutup.");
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
      setShiftMode("open");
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
        else setShiftMode("open");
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
    async function loadShift() {
      try {
        const response = await fetch("/api/pos/shift", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Status shift tidak dapat dimuat.");
        if (cancelled) return;
        const currentShift = (data.activeShift ?? null) as ActiveCashierShift | null;
        setActiveShift(currentShift);
        setShiftBlocked(Boolean(data.blocked));
        if (currentShift?.cashAccountId && currentShift.cashierId === cashierId) setSelectedCashId(currentShift.cashAccountId);
        setShiftReady(true);
        if (!currentShift) setShiftMode("open");

        let closeBeforeLogout = false;
        try {
          closeBeforeLogout = sessionStorage.getItem("kasku_close_shift_before_logout") === "1";
          if (closeBeforeLogout) sessionStorage.removeItem("kasku_close_shift_before_logout");
        } catch { /* ignore storage errors */ }
        if (closeBeforeLogout) {
          if (currentShift?.cashierId === cashierId && data.canClose) {
            setLogoutAfterClose(true);
            setShiftMode("close");
            setShiftBlocked(false);
          } else if (currentShift?.cashierId === cashierId) {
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
  }, [cashierId]);

  const activeChannelCfg = useMemo(
    () => channelSettings.channels.find((c) => c.channelId === channel) ?? channelSettings.channels[0],
    [channelSettings, channel]
  );
  const activeChannelMeta = CHANNEL_META[channel];

  // Fungsi kalkulasi harga produk berdasarkan channel & diskon coret
  const getProductPriceInfo = (p: ProductItem) => {
    const channelPrice = getProductPriceForChannel(p.sellPrice, p.id, channel, channelSettings);
    const strikePrice = channelSettings.strikePromos[p.id];
    const hasPromoStrike = typeof strikePrice === "number" && strikePrice > 0;
    return {
      price: hasPromoStrike ? strikePrice : channelPrice,
      originalPrice: channelPrice,
      hasPromoStrike,
    };
  };

  const getProductPrice = (p: ProductItem) => getProductPriceInfo(p).price;

  // Filter Produk
  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const matchCat = selectedCat === "all" || p.categoryId === selectedCat;
      const q = search.trim().toLowerCase();
      const matchSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });
  }, [products, selectedCat, search]);

  // Cart operations
  function addToCart(p: ProductItem) {
    const groups = getProductVariantGroups(p.id, channelSettings);
    if (groups.length > 0) {
      setVariantModalProduct(p);
      setVariantSelections({});
      return;
    }
    const channelPrice = getProductPrice(p);
    setCart((prev) => {
      const existing = prev.find((it) => it.cartKey === p.id);
      if (existing) {
        return prev.map((it) =>
          it.cartKey === p.id ? { ...it, qty: it.qty + 1 } : it
        );
      }
      return [...prev, { cartKey: p.id, product: p, qty: 1, discountRp: 0, customPrice: channelPrice }];
    });
  }

  function confirmAddWithVariants() {
    if (!variantModalProduct) return;
    const p = variantModalProduct;
    const groups = getProductVariantGroups(p.id, channelSettings);
    const chosenOptions = groups.flatMap((g) => {
      const selIds = variantSelections[g.id] ?? [];
      return g.options.filter((o) => selIds.includes(o.id));
    });
    const extraPrice = chosenOptions.reduce((s, o) => s + (o.extraPrice || 0), 0);
    const variantsLabel = chosenOptions.map((o) => o.name).join(", ");
    const sortedIds = chosenOptions.map((o) => o.id).sort().join(",");
    const cartKey = sortedIds ? `${p.id}__${sortedIds}` : p.id;
    const unitPrice = getProductPrice(p) + extraPrice;

    setCart((prev) => {
      const existing = prev.find((it) => it.cartKey === cartKey);
      if (existing) {
        return prev.map((it) =>
          it.cartKey === cartKey ? { ...it, qty: it.qty + 1 } : it
        );
      }
      return [
        ...prev,
        {
          cartKey,
          product: p,
          qty: 1,
          discountRp: 0,
          customPrice: unitPrice,
          variantsLabel: variantsLabel || undefined,
          variantsExtraPrice: extraPrice,
        },
      ];
    });
    setVariantModalProduct(null);
    setVariantSelections({});
  }

  // Jika channel diganti, sesuaikan harga item di keranjang
  function handleChannelChange(newChannel: ChannelId) {
    setChannel(newChannel);
    setCart((prev) =>
      prev.map((it) => {
        const newPrice = getProductPriceForChannel(it.product.sellPrice, it.product.id, newChannel, channelSettings) + (it.variantsExtraPrice ?? 0);
        return { ...it, customPrice: newPrice };
      })
    );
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
    setCart([]);
    setTendered(0);
    setExtraDiscountTotal(0);
    setDeliverySubsidy(0);
    setError("");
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

  // Otomatis diskon total belanja jika promo bill aktif
  const autoBillDiscount = useMemo(() => {
    return 0; // Bill promo kini dikelola dari program promo di channel settings
  }, [rawSubtotal]);

  // Grand Total setelah diskon otomatis & diskon manual
  const grandTotal = Math.max(0, rawSubtotal - autoBillDiscount - (Number(extraDiscountTotal) || 0));

  // Hitung estimasi potongan platform & penerimaan bersih untuk channel online
  const activeScheme = useMemo(
    () =>
      channelSettings.schemes.find((s) => s.id === activeChannelCfg?.defaultSchemeId) ??
      channelSettings.schemes[0] ??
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
      autoBillDiscount + (Number(extraDiscountTotal) || 0),
      Number(deliverySubsidy) || 0,
      activeChannelCfg,
      activeScheme,
      channelSettings
    );
  }, [cart, autoBillDiscount, extraDiscountTotal, deliverySubsidy, activeChannelCfg, activeScheme, channelSettings]);

  const netTotalToReceive = channel !== "offline" ? posCalcResult.netRevenue : grandTotal;

  const totalDiscountAmount = useMemo(() => {
    let itemDiscounts = 0;
    for (const item of cart) {
      const price = item.customPrice ?? getProductPrice(item.product);
      const lineRaw = price * item.qty;
      itemDiscounts += Math.min(item.discountRp * item.qty, lineRaw);
    }
    return itemDiscounts + autoBillDiscount + (Number(extraDiscountTotal) || 0);
  }, [cart, autoBillDiscount, extraDiscountTotal, activeChannelCfg]);

  const change = Math.max(0, (tendered || 0) - grandTotal);

  // Preset Uang Pas & Uang Pecahan Cepat
  const quickCashOptions = useMemo(() => {
    if (grandTotal <= 0) return [];
    const base = [grandTotal];
    const multiples = [10000, 20000, 50000, 100000];
    for (const m of multiples) {
      const ceilVal = Math.ceil(grandTotal / m) * m;
      if (!base.includes(ceilVal)) base.push(ceilVal);
    }
    return base.sort((a, b) => a - b).slice(0, 4);
  }, [grandTotal]);

  async function handleCheckout() {
    if (cart.length === 0) return;
    setError("");
    setLoading(true);

    try {
      const effectivePaymentMethod = channel !== "offline" ? CHANNEL_META[channel].name : paymentMethod;
      const res = await fetch("/api/pos/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cashAccountId: channel === "offline" && paymentMethod === "Tunai"
            ? activeShift?.cashAccountId
            : selectedCashId || cashAccounts[0]?.id,
          paymentMethod: effectivePaymentMethod,
          tenderedAmount: channel === "offline" && paymentMethod === "Tunai" ? (tendered || netTotalToReceive) : netTotalToReceive,
          channelId: channel,
          channel: CHANNEL_META[channel].name,
          schemeId: activeChannelCfg?.defaultSchemeId,
          extraDiscount: Number(extraDiscountTotal) || 0,
          deliverySubsidy: Number(deliverySubsidy) || 0,
          items: cart.map((it) => ({
            productId: it.product.id,
            qty: it.qty,
            unitPrice: it.customPrice ?? getProductPrice(it.product),
            discountRp: it.discountRp,
            variantsLabel: it.variantsLabel,
          })),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Gagal memproses transaksi kasir.");
        setLoading(false);
        return;
      }

      setCheckoutSuccess({
        invoiceNo: data.invoice.invoiceNo,
        transactionNo: data.invoice.transactionNo,
        recapInvoiceNo: data.invoice.recapInvoiceNo,
        isOnlineRecap: Boolean(data.invoice.isOnlineRecap),
        channelName: CHANNEL_META[channel].name,
        subtotal: rawSubtotal,
        discountTotal: totalDiscountAmount,
        grossTotal: rawSubtotal,
        commissionAmount: data.invoice.commissionAmount || 0,
        fixedFeeAmount: data.invoice.fixedFeeAmount || 0,
        deliverySubsidy: Number(deliverySubsidy) || 0,
        netRevenue: data.invoice.netRevenue ?? data.invoice.grandTotal,
        grandTotal: data.invoice.grandTotal,
        tenderedAmount: data.invoice.tenderedAmount,
        changeAmount: data.invoice.changeAmount,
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
          };
        }),
        date: new Date().toLocaleString("id-ID"),
      });

      resetOrder();
    } catch {
      setError("Terjadi kesalahan jaringan.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden bg-slate-100 flex flex-col pb-20 lg:pb-0">
      {/* Top Bar Kasir */}
      <header className="bg-white border-b border-slate-200 px-3 py-2.5 sm:px-4 sm:py-3 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="lg:hidden p-2 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition shrink-0"
            aria-label="Buka menu karyawan"
            aria-expanded={mobileMenuOpen}
          >
            <Menu className="w-5 h-5" />
          </button>
          <Link
            href="/"
            className="hidden lg:inline-flex p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition shrink-0"
            title="Kembali ke Dashboard KASKU"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="font-bold text-slate-900 text-base sm:text-lg leading-tight">Kasir POS</h1>
              <span className="text-[10px] sm:text-[11px] font-semibold bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full truncate max-w-28 sm:max-w-none">
                {company.name}
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-500 truncate">Pilih produk untuk membuat transaksi</p>
          </div>
        </div>

        {/* Tipe Pelanggan / Channel Selector */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <div className="hidden lg:flex items-center gap-2 min-w-0">
          <div className="flex items-center bg-slate-100 p-1 rounded-2xl border border-slate-200 min-w-0">
            <Users className="w-4 h-4 text-slate-500 ml-2 mr-1 hidden md:block" />
            <div className="flex gap-1 overflow-x-auto no-scrollbar">
              {visibleChannels.map((cid) => {
                const meta = CHANNEL_META[cid];
                const cfg = channelSettings.channels.find((c) => c.channelId === cid);
                return (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => handleChannelChange(cid)}
                    className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
                      channel === cid
                        ? "bg-white text-slate-900 shadow-xs border border-slate-200"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <ChannelLogo channelId={cid} size={16} />
                    <span>{meta.badge}</span>
                    {cfg && cfg.commissionPct > 0 && (
                      <span className="text-[9px] text-rose-600 font-extrabold">-{cfg.commissionPct}%</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
            title="Keluar dan tutup shift"
            aria-label="Keluar dan tutup shift"
            className="hidden lg:inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <LogOut size={16} />
            <span>{loggingOut ? "Keluar…" : "Keluar"}</span>
          </button>
        </div>
      </header>

      {/* Cash account and POS history have their own toolbar, separate from channel navigation. */}
      <section className="border-b border-slate-200 bg-white px-3 py-2.5 sm:px-4">
        <div className="grid w-full grid-cols-2 gap-2 lg:flex lg:justify-end">
          {channel === "offline" && (
            <button
              type="button"
              onClick={() => setCashPickerOpen(true)}
              className="inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:flex-none sm:px-3"
            >
              <Wallet size={15} className="shrink-0 text-blue-600" />
              <span>Kas Tunai</span>
            </button>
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

      {/* Mobile employee navigation: only render destinations allowed for this account. */}
      <div className={`fixed inset-0 z-[70] lg:hidden ${mobileMenuOpen ? "pointer-events-auto" : "pointer-events-none"}`}>
        <button
          type="button"
          aria-label="Tutup menu"
          tabIndex={mobileMenuOpen ? 0 : -1}
          onClick={() => setMobileMenuOpen(false)}
          className={`absolute inset-0 bg-slate-950/55 transition-opacity ${mobileMenuOpen ? "opacity-100" : "opacity-0"}`}
        />
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Menu karyawan"
          aria-hidden={!mobileMenuOpen}
          inert={!mobileMenuOpen}
          className={`absolute inset-y-0 left-0 flex w-[min(320px,88vw)] flex-col bg-white shadow-2xl transition-transform duration-200 ${mobileMenuOpen ? "translate-x-0" : "-translate-x-full"}`}
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-4">
            <div className="min-w-0">
              <p className="font-bold text-slate-900">Menu</p>
              <p className="truncate text-xs text-slate-500">{company.name}</p>
            </div>
            <button type="button" onClick={() => setMobileMenuOpen(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Tutup menu">
              <X size={20} />
            </button>
          </div>
          <nav className="flex-1 overflow-y-auto p-3" aria-label="Menu yang diizinkan">
            <ul className="space-y-1">
              {permittedMobileMenus.map(({ label, href, Icon }) => (
                <li key={href}>
                  <Link
                    href={href}
                    prefetch={false}
                    onClick={() => setMobileMenuOpen(false)}
                    aria-current={href === "/kasir" ? "page" : undefined}
                    className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition ${href === "/kasir" ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-100"}`}
                  >
                    <Icon size={18} aria-hidden="true" />
                    <span>{label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="border-t border-slate-200 p-3">
            {logoutError && <p role="alert" className="mb-2 px-3 text-xs text-rose-600">{logoutError}</p>}
            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
              className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-60"
            >
              <LogOut size={18} aria-hidden="true" />
              <span>{loggingOut ? "Keluar…" : "Keluar"}</span>
            </button>
          </div>
        </aside>
      </div>

      {(!shiftReady || shiftMode || shiftBlocked || shiftSummary || (shiftError && !activeShift)) && (
        <div className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/55 p-0 backdrop-blur-[2px] sm:items-center sm:p-4">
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
                      <select value={openingCashAccountId} onChange={(event) => setOpeningCashAccountId(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm">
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
                  <button type="button" onClick={() => { setShiftSummary(null); setLogoutAfterClose(false); router.replace("/"); }} className="min-h-12 w-full rounded-xl bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-700">Kembali ke Beranda</button>
                ) : (
                  <button type="button" onClick={() => void finishShiftSummary(logoutAfterClose)} className="min-h-12 w-full rounded-xl bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-700">{logoutAfterClose ? "Selesai dan Keluar" : "Buka Shift Berikutnya"}</button>
                )}
                {!logoutAfterClose && !(isOwner && shiftSummary.cashierId !== cashierId) && <button type="button" onClick={() => void finishShiftSummary(true)} className="min-h-11 w-full rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50">Selesai dan Keluar</button>}
              </div>
            ) : shiftBlocked && activeShift ? (
              <div className="space-y-4 text-center">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-700"><Users size={22} /></span>
                <div>
                  <h2 id="pos-shift-title" className="text-xl font-bold text-slate-900">{activeShift.status === "CLOSING" ? "Shift sedang ditutup" : "Kasir sedang digunakan"}</h2>
                  <p className="mt-2 text-sm leading-5 text-slate-600">{activeShift.status === "CLOSING" ? "Penutupan kas sedang diproses. Tunggu sebentar lalu muat ulang status shift." : `${activeShift.cashierName} membuka shift pada ${new Date(activeShift.openedAt).toLocaleString("id-ID")}. Minta kasir aktif atau owner menutup shift sebelum kasir lain memakai POS.`}</p>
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
                <button type="button" onClick={() => { setShiftReady(false); setShiftError(""); void refreshShift().then((state) => { if (!state.currentShift) setShiftMode("open"); }).catch((error) => setShiftError(error instanceof Error ? error.message : "Gagal memuat shift.")).finally(() => setShiftReady(true)); }} className="min-h-11 w-full rounded-xl bg-blue-600 px-4 text-sm font-bold text-white">Coba lagi</button>
                <button type="button" onClick={() => void finishLogout()} className="min-h-11 w-full rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600">Keluar</button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Full-width order-type picker on mobile so every option stays readable and easy to tap. */}
      <section className="lg:hidden bg-white border-b border-slate-200 px-3 py-3 space-y-2">
        <h2 className="text-xs font-bold text-slate-500">Jenis pesanan</h2>
        <div className="grid grid-cols-2 gap-2">
          {visibleChannels.map((cid) => {
            const meta = CHANNEL_META[cid];
            const cfg = channelSettings.channels.find((c) => c.channelId === cid);
            const selected = channel === cid;
            return (
              <button
                key={cid}
                type="button"
                onClick={() => handleChannelChange(cid)}
                aria-pressed={selected}
                className={`min-h-12 w-full rounded-xl border px-3 py-2 text-sm font-bold transition flex items-center justify-center gap-2 ${
                  selected
                    ? "border-blue-500 bg-blue-50 text-blue-700 ring-2 ring-blue-500/15"
                    : "border-slate-200 bg-white text-slate-700 active:bg-slate-50"
                }`}
              >
                <ChannelLogo channelId={cid} size={18} />
                <span className="truncate">{meta.badge}</span>
                {cfg && cfg.commissionPct > 0 && (
                  <span className="shrink-0 text-[10px] text-rose-600 font-extrabold">-{cfg.commissionPct}%</span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {cashPickerOpen && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/50 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setCashPickerOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="pos-cash-title" className="max-h-[85vh] w-full overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:max-w-lg sm:rounded-2xl">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div><h2 id="pos-cash-title" className="text-lg font-bold text-slate-900">Kas Tunai Shift</h2><p className="mt-1 text-sm text-slate-500">Akun kas tunai dikunci sampai shift ini ditutup.</p></div>
              <button type="button" onClick={() => setCashPickerOpen(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Tutup"><X size={19} /></button>
            </div>
            {cashAccounts.length === 0 ? <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Belum ada akun kas/bank. Tambahkan akun melalui menu Kas &amp; Bank.</p> : <div className="space-y-2">
              {cashAccounts.filter((account) => !activeShift?.cashAccountId || account.id === activeShift.cashAccountId).map((account) => <button key={account.id} type="button" onClick={() => { setSelectedCashId(account.id); setCashPickerOpen(false); }} className={`flex min-h-16 w-full items-center justify-between gap-3 rounded-xl border p-3 text-left ${selectedCashId === account.id ? "border-blue-500 bg-blue-50 ring-1 ring-blue-500" : "border-slate-200 hover:bg-slate-50"}`}>
                <span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-800">{account.name}</span><span className="mt-1 block text-xs text-slate-500">Saldo akun</span></span>
                <span className="shrink-0 text-sm font-bold text-slate-800">{fmtIDR(account.balance)}</span>
              </button>)}
            </div>}
            <button type="button" onClick={() => setCashPickerOpen(false)} className="mt-4 min-h-11 w-full rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">Selesai</button>
          </section>
        </div>
      )}

      {historyOpen && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/50 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setHistoryOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="pos-history-title" className="flex max-h-[88vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-w-3xl sm:rounded-2xl">
            <header className="flex items-start justify-between gap-3 border-b border-slate-200 p-4 sm:p-5">
              <div><h2 id="pos-history-title" className="text-lg font-bold text-slate-900">Riwayat Penjualan POS</h2><p className="mt-1 text-xs text-slate-500">Maksimal 100 transaksi POS terbaru.</p></div>
              <button type="button" onClick={() => setHistoryOpen(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Tutup"><X size={19} /></button>
            </header>
            <div className="overflow-y-auto p-3 sm:p-5">
              {historyLoading ? <div className="space-y-3 p-2">{[1, 2, 3, 4].map((row) => <div key={row} className="h-14 animate-pulse rounded-xl bg-slate-100" />)}</div> : posHistory.length === 0 ? <div className="px-4 py-12 text-center"><ReceiptText className="mx-auto mb-3 text-slate-300" size={30} /><p className="font-semibold text-slate-700">Belum ada penjualan POS</p><p className="mt-1 text-sm text-slate-500">Transaksi dari Kasir POS akan muncul di sini.</p></div> : <div className="space-y-2">
                {posHistory.map((transaction) => <article key={transaction.id} className="rounded-xl border border-slate-200 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><p className="truncate text-sm font-semibold text-blue-700">{transaction.transactionNo}</p><p className="mt-1 truncate text-xs text-slate-500">{transaction.channelName} · {transaction.contactName}</p><p className="mt-1 text-[11px] text-slate-400">{new Date(transaction.transDate).toLocaleString("id-ID")} · Kasir {transaction.cashierName}</p></div>
                    <div className="shrink-0 text-right"><p className="text-sm font-bold text-slate-800">{fmtIDR(transaction.grandTotal)}</p><p className="mt-1 text-[11px] text-slate-500">{transaction.paymentMethod}{transaction.cashAccountName ? ` · ${transaction.cashAccountName}` : ""}</p></div>
                  </div>
                  <p className="mt-2 border-t border-slate-100 pt-2 text-xs text-slate-600">{transaction.items.map((item) => `${item.qty}× ${item.description}`).join(", ")}</p>
                  {transaction.invoiceNo && <p className="mt-1 text-[11px] text-slate-400">Terkait invoice {transaction.invoiceNo}</p>}
                </article>)}
              </div>}
            </div>
            <footer className="border-t border-slate-200 p-3 sm:px-5"><Link href="/penjualan" className="flex min-h-11 items-center justify-center rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50">Buka daftar tagihan penjualan</Link></footer>
          </section>
        </div>
      )}

      {/* Main Content: 2 Kolom (Katalog Menu + Keranjang Kasir) */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Kolom Kiri: Katalog Menu / Produk */}
        <div className="flex-1 p-3 sm:p-4 lg:p-6 overflow-y-auto space-y-4">
          {/* Channel Info Banner jika channel ojol */}
          {activeChannelCfg && (activeChannelCfg.commissionPct > 0 || activeChannelCfg.markupPct > 0) && (
            <div className="bg-blue-50 border border-blue-200 text-blue-800 text-xs px-4 py-2.5 rounded-2xl flex items-center justify-between">
              <span className="font-semibold">
                Mode: <strong>{CHANNEL_META[channel].name}</strong>
                {activeChannelCfg.markupPct > 0 && ` · Markup +${activeChannelCfg.markupPct}%`}
                {activeChannelCfg.commissionPct > 0 && ` · Komisi ${activeChannelCfg.commissionPct}%`}
                {activeChannelCfg.fixedFeePerOrder > 0 && ` + Rp ${activeChannelCfg.fixedFeePerOrder.toLocaleString("id-ID")}/order`}
              </span>
              <span className="text-[11px] bg-white px-2 py-0.5 rounded-lg border border-blue-200 font-bold">Aktif</span>
            </div>
          )}

          {/* Search + Category Filter */}
          <div className="space-y-3 lg:sticky lg:top-0 lg:z-10 lg:-mt-1 lg:pt-1 lg:bg-slate-100">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari produk atau SKU..."
                className="w-full pl-10 pr-4 py-3 bg-white border border-slate-200 rounded-2xl text-sm shadow-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
            </div>

            {/* Category Pills */}
            <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
              <button
                type="button"
                onClick={() => setSelectedCat("all")}
                className={`px-4 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition ${
                  selectedCat === "all"
                    ? "bg-blue-600 text-white shadow-xs"
                    : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                }`}
              >
                Semua ({products.length})
              </button>
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCat(c.id)}
                  className={`px-4 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition ${
                    selectedCat === c.id
                      ? "bg-blue-600 text-white shadow-xs"
                      : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>

          {/* Mobile uses compact list rows; desktop keeps product cards. */}
          <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-4 gap-2 sm:gap-3">
            {filteredProducts.map((p) => {
              const inCartQty = cart.filter((it) => it.product.id === p.id).reduce((s, it) => s + it.qty, 0);
              const inCart = inCartQty > 0;
              const priceInfo = getProductPriceInfo(p);
              return (
                <div
                  key={p.id}
                  onClick={() => addToCart(p)}
                  className={`bg-white rounded-xl sm:rounded-2xl border p-2.5 sm:p-3.5 shadow-xs flex flex-row sm:flex-col sm:justify-between items-center sm:items-stretch gap-3 sm:gap-0 cursor-pointer transition active:scale-[0.98] select-none hover:border-blue-300 relative ${
                    inCart ? "border-blue-500 ring-2 ring-blue-500/20" : "border-slate-200"
                  }`}
                >
                  <div className="h-16 w-16 sm:h-auto sm:w-auto sm:mb-3 sm:aspect-[4/3] shrink-0 overflow-hidden rounded-lg sm:rounded-xl bg-slate-100">
                    {p.imageKey ? (
                      // The private R2 object is streamed through an authenticated same-origin route.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`/api/products/${p.id}/image`} alt={p.name} loading="lazy" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-slate-400">Foto menu</div>
                    )}
                  </div>
                  {inCart && (
                    <span className="absolute -top-1 left-1 sm:-top-2 sm:right-1 sm:left-auto bg-blue-600 text-white text-xs font-bold w-6 h-6 rounded-full flex items-center justify-center shadow-md">
                      {inCartQty}
                    </span>
                  )}
                  {priceInfo.hasPromoStrike && (
                    <span className="absolute top-1 right-1 sm:top-2 sm:right-2 bg-rose-50 text-rose-700 text-[10px] font-extrabold px-1.5 py-0.5 rounded-md border border-rose-200">
                      PROMO
                    </span>
                  )}
                  <div className="flex min-w-0 flex-1 items-center justify-between gap-2 sm:hidden">
                    <div className="min-w-0">
                      <span className="block truncate text-[10px] font-semibold text-slate-400">{p.categoryName}</span>
                      <h3 className="mt-0.5 line-clamp-2 text-sm font-bold leading-tight text-slate-900">{p.name}</h3>
                      <span className="mt-1 block text-sm font-extrabold text-blue-600">{fmtIDR(priceInfo.price)}</span>
                    </div>
                    <button
                      type="button"
                      onClick={(event) => { event.stopPropagation(); addToCart(p); }}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 active:bg-blue-100"
                      aria-label={`Tambah ${p.name}`}
                    >
                      <Plus className="h-5 w-5" />
                    </button>
                  </div>
                  <div className="hidden sm:block">
                    <span className="text-[10px] font-semibold text-slate-400 block truncate">
                      {p.categoryName}
                    </span>
                    <h3 className="font-bold text-slate-900 text-sm mt-0.5 line-clamp-2 leading-tight">
                      {p.name}
                    </h3>
                  </div>
                  <div className="hidden sm:flex mt-3 pt-2 border-t border-slate-100 items-center justify-between">
                    <div>
                      <span className="font-extrabold text-blue-600 text-sm block">
                        {fmtIDR(priceInfo.price)}
                      </span>
                      {priceInfo.hasPromoStrike ? (
                        <span className="text-[10px] text-slate-400 line-through block">
                          {fmtIDR(priceInfo.originalPrice)}
                        </span>
                      ) : activeChannelCfg.markupPct > 0 ? (
                        <span className="text-[10px] text-slate-400 line-through block">
                          {fmtIDR(p.sellPrice)}
                        </span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        addToCart(p);
                      }}
                      className="p-2 rounded-xl bg-blue-50 text-blue-600 hover:bg-blue-100"
                      aria-label="Tambah"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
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
        <div className={`${mobileCartOpen ? "translate-y-0" : "translate-y-full lg:translate-y-0"} fixed lg:static inset-x-0 bottom-0 lg:inset-auto w-full lg:w-[420px] h-[min(88vh,760px)] lg:h-full lg:min-h-0 bg-white border-t lg:border-t-0 lg:border-l border-slate-200 rounded-t-[2rem] lg:rounded-none flex flex-col shadow-2xl lg:shadow-lg z-40 transition-transform duration-300`}>
          <div className="p-3.5 border-b border-slate-100 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <ShoppingCart className="w-5 h-5 text-blue-600" />
              <h2 className="font-bold text-slate-900 text-base">Pesanan ({CHANNEL_META[channel].badge})</h2>
              <span className="bg-slate-100 text-slate-700 text-xs px-2 py-0.5 rounded-full font-semibold">
                {cart.reduce((s, it) => s + it.qty, 0)} item
              </span>
            </div>
            {cart.length > 0 && (
              <button
                type="button"
                onClick={resetOrder}
                className="text-xs text-rose-500 hover:underline font-semibold flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileCartOpen(false)}
              className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Tutup keranjang"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* List Item Keranjang */}
          <div className="flex-1 min-h-[120px] p-3.5 overflow-y-auto space-y-2.5 max-h-[31vh] lg:max-h-none">
            {cart.map((it) => {
              const currentPrice = it.customPrice ?? getProductPrice(it.product);
              const lineRaw = currentPrice * it.qty;
              const lineDisc = Math.min(it.discountRp * it.qty, lineRaw);
              const lineNet = lineRaw - lineDisc;

              return (
                <div
                  key={it.cartKey}
                  className="p-3 rounded-2xl bg-slate-50 border border-slate-100 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 text-sm truncate">
                        {it.product.name}
                      </div>
                      {it.variantsLabel && (
                        <div className="text-[11px] text-purple-600 font-semibold mt-0.5">
                          {it.variantsLabel}
                        </div>
                      )}
                      <div className="text-xs text-slate-400 flex items-center gap-2">
                        <span>{fmtIDR(currentPrice)} / {it.product.unit}</span>
                        {channel !== "offline" && getProductFixedCommission(it.product.id, channel, channelSettings) > 0 && (
                          <span className="text-[10px] font-bold bg-rose-50 text-rose-600 px-1.5 py-0.5 rounded border border-rose-200">
                            Pot. Tetap {fmtIDR(getProductFixedCommission(it.product.id, channel, channelSettings))}/porsi
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeItem(it.cartKey)}
                      className="p-1 text-slate-300 hover:text-rose-500"
                      title="Hapus"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Kontrol Qty, Diskon Item (%), dan Total Line */}
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                    <div className="flex items-center border border-slate-200 bg-white rounded-lg">
                      <button
                        type="button"
                        onClick={() => updateQty(it.cartKey, -1)}
                        className="p-1.5 text-slate-500 hover:text-slate-800"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-7 text-center font-bold text-xs text-slate-800">
                        {it.qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(it.cartKey, 1)}
                        className="p-1.5 text-slate-500 hover:text-slate-800"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>

                    {/* Diskon Item (Rp / pcs) */}
                    <div className="flex items-center gap-1">
                      <div className="relative">
                        <span className="text-[10px] font-bold text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none">
                          Rp
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="500"
                          value={it.discountRp || ""}
                          onChange={(e) => updateItemDiscount(it.cartKey, Number(e.target.value))}
                          placeholder="0"
                          title="Diskon nominal per pcs (Rp)"
                          className="w-24 pl-7 pr-2 py-1 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-right"
                        />
                      </div>
                    </div>

                    <div className="text-right">
                      {it.discountRp > 0 && (
                        <span className="text-[10px] text-slate-400 line-through block">
                          {fmtIDR(lineRaw)}
                        </span>
                      )}
                      <span className="font-bold text-sm text-slate-900">{fmtIDR(lineNet)}</span>
                    </div>
                  </div>
                </div>
              );
            })}

            {cart.length === 0 && (
              <div className="h-44 flex flex-col items-center justify-center text-slate-400 text-sm">
                <ShoppingCart className="w-8 h-8 stroke-[1.5] mb-2 text-slate-300" />
                <span>Keranjang masih kosong</span>
                <span className="text-xs text-slate-400">Klik menu di sebelah kiri untuk menambah</span>
              </div>
            )}
          </div>

          {/* Form Pembayaran & Checkout */}
          <div className="shrink-0 p-3.5 border-t border-slate-100 bg-slate-50/50 space-y-2.5">
            {error && (
              <div className="p-2.5 rounded-xl bg-rose-50 text-rose-700 text-xs font-semibold">
                {error}
              </div>
            )}

            {/* Metode Pembayaran & Akun Kas (hanya untuk Offline / Dine In) */}
            {channel === "offline" ? (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Metode Bayar
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => {
                      const method = e.target.value;
                      setPaymentMethod(method);
                      const mappedAccountId = paymentAccountMappings[method];
                      setSelectedCashId(
                        method === "Tunai" && activeShift?.cashAccountId
                          ? activeShift.cashAccountId
                          : mappedAccountId && cashAccounts.some((account) => account.id === mappedAccountId)
                          ? mappedAccountId
                          : defaultCashId
                      );
                    }}
                    className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-xl font-medium"
                  >
                    <option value="Tunai">Tunai / Cash</option>
                    <option value="QRIS">QRIS</option>
                    <option value="Transfer Bank">Transfer Bank</option>
                    <option value="Kartu Debit">Kartu Debit</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Masuk ke Kas/Bank
                  </label>
                  <select
                    value={selectedCashId}
                    onChange={(e) => setSelectedCashId(e.target.value)}
                    disabled={paymentMethod === "Tunai" && Boolean(activeShift?.cashAccountId)}
                    className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-xl font-medium"
                  >
                    {cashAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-blue-50/70 border border-blue-200 text-xs text-blue-800">
                <span className="font-semibold flex items-center gap-2">
                  <ChannelLogo channelId={channel} size={16} />
                  Pembayaran via {CHANNEL_META[channel].name}
                </span>
                <span className="text-[11px] font-bold">Otomatis</span>
              </div>
            )}

            {/* Diskon Otomatis Total Belanja jika aktif */}
            {autoBillDiscount > 0 && (
              <div className="flex items-center justify-between p-2.5 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-800">
                <span className="font-semibold">Promo Min. Belanja</span>
                <span className="font-extrabold">- {fmtIDR(autoBillDiscount)}</span>
              </div>
            )}

            {/* Diskon Tambahan / Voucher Kasir & Diskon Ongkir */}
            {cart.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 p-2 bg-white rounded-xl border border-slate-200 text-xs">
                  <div className="flex items-center gap-1.5 text-slate-600 font-semibold">
                    <Tag className="w-3.5 h-3.5 text-blue-600" />
                    <span>Potongan / Diskon (Rp)</span>
                  </div>
                  <input
                    type="number"
                    min="0"
                    value={extraDiscountTotal || ""}
                    onChange={(e) => setExtraDiscountTotal(Number(e.target.value))}
                    placeholder="0"
                    className="w-28 px-2 py-1 border border-slate-300 rounded-lg font-bold text-right text-xs"
                  />
                </div>

                {channel !== "offline" && (
                  <div className="flex items-center justify-between gap-2 p-2 bg-white rounded-xl border border-slate-200 text-xs">
                    <div className="flex items-center gap-1.5 text-slate-600 font-semibold">
                      <Tag className="w-3.5 h-3.5 text-amber-600" />
                      <span>Diskon / Subsidi Ongkir (Rp)</span>
                    </div>
                    <input
                      type="number"
                      min="0"
                      value={deliverySubsidy || ""}
                      onChange={(e) => setDeliverySubsidy(Number(e.target.value))}
                      placeholder="0"
                      className="w-28 px-2 py-1 border border-slate-300 rounded-lg font-bold text-right text-xs"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Input Uang Diterima (Hanya Jika Offline & Tunai) */}
            {channel === "offline" && paymentMethod === "Tunai" && cart.length > 0 && (
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-600">
                  Uang Diterima
                </label>
                <div className="flex gap-1.5 flex-wrap">
                  {quickCashOptions.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setTendered(amt)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition ${
                        tendered === amt
                          ? "bg-blue-600 text-white border-blue-600"
                          : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      {amt === grandTotal ? "Uang Pas" : fmtIDR(amt)}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  value={tendered || ""}
                  onChange={(e) => setTendered(Number(e.target.value))}
                  placeholder={`Min. ${grandTotal}`}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold text-right"
                />
              </div>
            )}

            {/* Total Ringkasan */}
            <div className="space-y-1 pt-2 border-t border-slate-200">
              {totalDiscountAmount > 0 && (
                <div className="flex justify-between items-center text-xs font-semibold text-rose-600">
                  <span>Total Potongan</span>
                  <span>- {fmtIDR(totalDiscountAmount)}</span>
                </div>
              )}
              {channel !== "offline" && cart.length > 0 && (posCalcResult.commissionAmount > 0 || posCalcResult.fixedFee > 0 || posCalcResult.deliverySubsidy > 0) && (
                <div className="p-2.5 rounded-xl bg-amber-50/80 border border-amber-200 text-xs space-y-1 my-1.5">
                  <div className="flex justify-between text-slate-600">
                    <span>Harga Jual ({CHANNEL_META[channel].badge})</span>
                    <span className="font-semibold">{fmtIDR(grandTotal)}</span>
                  </div>
                  {posCalcResult.commissionAmount > 0 && (
                    <div className="flex justify-between text-rose-600">
                      <span>
                        {posCalcResult.specialCommissionAmount > 0 && posCalcResult.pctCommissionAmount > 0
                          ? `Komisi (${activeChannelCfg.commissionPct}%) + Pot. Khusus`
                          : posCalcResult.specialCommissionAmount > 0
                            ? "Potongan Khusus Produk"
                            : `Komisi Aplikasi (${activeChannelCfg.commissionPct}%)`}
                      </span>
                      <span className="font-semibold">- {fmtIDR(posCalcResult.commissionAmount)}</span>
                    </div>
                  )}
                  {posCalcResult.fixedFee > 0 && (
                    <div className="flex justify-between text-rose-600">
                      <span>Biaya Tetap Platform</span>
                      <span className="font-semibold">- {fmtIDR(posCalcResult.fixedFee)}</span>
                    </div>
                  )}
                  {posCalcResult.deliverySubsidy > 0 && (
                    <div className="flex justify-between text-rose-600">
                      <span>Diskon / Subsidi Ongkir</span>
                      <span className="font-semibold">- {fmtIDR(posCalcResult.deliverySubsidy)}</span>
                    </div>
                  )}
                </div>
              )}
              <div className="flex justify-between items-center text-sm font-bold text-slate-900">
                <span>{channel !== "offline" ? "Penerimaan Bersih (Net)" : "Total Tagihan"}</span>
                <span className="text-xl text-blue-600 font-extrabold">{fmtIDR(netTotalToReceive)}</span>
              </div>
              {channel === "offline" && paymentMethod === "Tunai" && tendered > netTotalToReceive && (
                <div className="flex justify-between items-center text-xs font-semibold text-emerald-600">
                  <span>Kembalian</span>
                  <span>{fmtIDR(Math.max(0, (tendered || 0) - netTotalToReceive))}</span>
                </div>
              )}
            </div>

            {/* Tombol Selesaikan Transaksi */}
            <button
              type="button"
              disabled={loading || cart.length === 0 || (channel === "offline" && paymentMethod === "Tunai" && tendered > 0 && tendered < netTotalToReceive)}
              onClick={handleCheckout}
              className="w-full py-3.5 px-4 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-md active:scale-[0.99] transition disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {loading ? "Memproses..." : `Simpan Transaksi (${fmtIDR(netTotalToReceive)})`}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile cart summary */}
      <div className="lg:hidden fixed inset-x-0 bottom-0 z-30 px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] bg-gradient-to-t from-slate-100 via-slate-100 to-transparent pointer-events-none">
        <button
          type="button"
          onClick={() => setMobileCartOpen(true)}
          className="w-full pointer-events-auto flex items-center justify-between gap-3 px-4 py-3.5 rounded-2xl bg-blue-600 text-white shadow-xl shadow-blue-600/25 active:scale-[0.99] transition disabled:opacity-50"
          disabled={cart.length === 0}
        >
          <span className="flex items-center gap-2 text-sm font-bold">
            <span className="relative">
              <ShoppingCart className="w-5 h-5" />
              {cart.length > 0 && (
                <span className="absolute -right-2 -top-2 min-w-4 h-4 px-1 rounded-full bg-white text-blue-600 text-[10px] leading-4 text-center">
                  {cart.reduce((sum, item) => sum + item.qty, 0)}
                </span>
              )}
            </span>
            {cart.length > 0 ? "Lihat pesanan" : "Keranjang kosong"}
          </span>
          <span className="text-base font-extrabold">{fmtIDR(netTotalToReceive)}</span>
        </button>
      </div>

      {mobileCartOpen && (
        <button
          type="button"
          aria-label="Tutup keranjang"
          onClick={() => setMobileCartOpen(false)}
          className="lg:hidden fixed inset-0 bg-slate-950/35 z-30"
        />
      )}

      {/* Modal Pilih Variasi Menu */}
      {variantModalProduct && (() => {
        const groups = getProductVariantGroups(variantModalProduct.id, channelSettings);
        return (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-sm w-full p-6 space-y-4 shadow-2xl">
              <h3 className="font-bold text-slate-900 text-base">
                Pilih Variasi — {variantModalProduct.name}
              </h3>
              <div className="space-y-4 max-h-80 overflow-y-auto pr-1">
                {groups.map((g) => (
                  <div key={g.id}>
                    <div className="font-semibold text-sm text-slate-700 mb-1.5 flex items-center gap-1.5">
                      {g.name}
                      {g.required && <span className="text-[10px] text-rose-500 font-bold bg-rose-50 px-1.5 py-0.5 rounded">Wajib</span>}
                      <span className="text-[10px] text-slate-400">{g.selectionType === "single" ? "(Pilih 1)" : "(Bisa lebih)"}</span>
                    </div>
                    <div className="space-y-1.5">
                      {g.options.map((opt) => {
                        const sel = (variantSelections[g.id] ?? []).includes(opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setVariantSelections((prev) => {
                                const curr = prev[g.id] ?? [];
                                if (g.selectionType === "single") {
                                  return { ...prev, [g.id]: sel ? [] : [opt.id] };
                                }
                                return {
                                  ...prev,
                                  [g.id]: sel ? curr.filter((id) => id !== opt.id) : [...curr, opt.id],
                                };
                              });
                            }}
                            className={`w-full flex justify-between items-center px-3 py-2.5 rounded-xl border text-sm font-medium transition ${
                              sel
                                ? "bg-blue-50 border-blue-500 text-blue-800"
                                : "border-slate-200 text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <span className="text-base">{g.selectionType === "single" ? (sel ? "●" : "○") : (sel ? "☑" : "☐")}</span>
                              {opt.name}
                            </span>
                            {opt.extraPrice > 0 && (
                              <span className="text-xs text-slate-500 font-semibold">+{fmtIDR(opt.extraPrice)}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setVariantModalProduct(null)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={confirmAddWithVariants}
                  className="flex-1 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700"
                >
                  Tambah ke Keranjang
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal Sukses & Cetak Struk */}
      {checkoutSuccess && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 space-y-4 shadow-2xl">
            <div className="text-center space-y-1">
              <div className="w-12 h-12 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-2">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">Transaksi Berhasil!</h3>
              <p className="text-xs text-slate-500 font-mono">{checkoutSuccess.transactionNo}</p>
              <p className="text-[11px] text-slate-400">Invoice: {checkoutSuccess.invoiceNo}</p>
            </div>

            {/* Tampilan Struk Kasir */}
            <div className="bg-slate-50 rounded-2xl p-4 border border-dashed border-slate-300 text-xs space-y-2 font-mono">
              <div className="text-center pb-2 border-b border-slate-200">
                <div className="font-bold text-sm">{company.name}</div>
                <div>{company.address || "Jl. Raya No. 1"}</div>
                <div className="mt-1 text-[11px] text-blue-600 font-bold uppercase tracking-wider">
                  [{checkoutSuccess.channelName}]
                </div>
                <div className="text-[10px] text-slate-400">{checkoutSuccess.date}</div>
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

            <div className="flex gap-2 pt-2">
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
                onClick={() => setCheckoutSuccess(null)}
                className="flex-1 py-2.5 px-3 rounded-xl bg-blue-600 text-white font-semibold text-xs hover:bg-blue-700"
              >
                Transaksi Baru
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
