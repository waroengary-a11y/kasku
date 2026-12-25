"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Banknote,
  Check,
  MapPin,
  Minus,
  Navigation,
  NotebookPen,
  Phone,
  Plus,
  QrCode,
  Search,
  ShoppingCart,
  Store,
  Trash2,
  X,
} from "lucide-react";

import { WORKER_ORIGIN } from "@/lib/request-origin";

// UI Self Order publik (pickup), HANYA dilayani Worker
// (Pages tidak melayani self order, perintah user 2026-12-26).
// Kontrak API:
// GET  /api/self-order/menu        -> MenuPayload
// POST /api/self-order/orders      -> OrderResult | { error }
// Foto menu: /api/self-order/image/{productId}
// Gambar QR: /api/self-order/qris-image

interface VariantOption {
  id: string;
  name: string;
  extraPrice: number;
}

interface VariantGroup {
  id: string;
  name: string;
  required: boolean;
  selectionType: string; // "single" = Pilih 1, selain itu Bisa lebih
  options: VariantOption[];
}

interface MenuProduct {
  id: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  hasImage: boolean;
  imageVersion?: string | null;
  price: number;
  payPrice: number;
  upPrice: number;
  originalPrice: number;
  hasPromoStrike: boolean;
  autoDiscountRp: number;
  variantGroups: VariantGroup[];
}

interface MenuPayload {
  company: {
    name: string;
    address?: string | null;
    phone?: string | null;
    /** Link Google Maps resto (isian owner / fallback pencarian server). */
    mapsUrl?: string | null;
  };
  categories: Array<{ id: string; name: string }>;
  products: MenuProduct[];
  qrisAvailable: boolean;
}

interface OrderResult {
  id: string;
  queueNo: string | number;
  /** Catatan global pelanggan seperti tersimpan server ("" bila kosong). */
  customerNote?: string;
  total: number;
  paymentMethod: "QRIS" | "KASIR";
  status: string;
  /** Token link tracking /tracking/[token]. */
  trackingToken?: string | null;
  qrisAvailable: boolean;
}

interface CartLine {
  cartKey: string;
  product: MenuProduct;
  qty: number;
  unitPayPrice: number; // payPrice + extra variasi
  variantOptionIds: string[];
  variantsLabel?: string;
  note?: string;
}

type View = "menu" | "review" | "success";
type PaymentMethod = "QRIS" | "KASIR";

// "Rp 13.000" persis fmtRp PosClient.
const fmtRp = (n: number) => `Rp ${Math.round(n || 0).toLocaleString("id-ID")}`;

// Harga UP yang dicoret di bawah harga bayar (pola kasir: coret = harga UP).
function upStrikePrice(p: MenuProduct): number {
  return p.upPrice > p.payPrice ? p.upPrice : p.price;
}

function validatePhone(raw: string): string {
  const cleaned = raw.replace(/[\s.\-()]/g, "");
  if (!cleaned) return "Nomor telepon wajib diisi.";
  const digits = cleaned.replace(/^\+/, "");
  const okPrefix = /^(\+62|62|0)8\d+$/.test(cleaned);
  if (!okPrefix || digits.length < 9 || digits.length > 15) {
    return "Nomor telepon tidak valid. Gunakan nomor Indonesia, contoh: 081234567890.";
  }
  return "";
}

// Cadangan bila API belum mengirim mapsUrl: pencarian Google Maps
// nama resto + alamat (server biasanya sudah mengirim link final).
function mapsSearchUrl(name?: string | null, address?: string | null): string | null {
  const query = [name?.trim() ?? "", address?.trim() ?? ""].filter(Boolean).join(" ");
  if (!query) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function ProductPhoto({ product, sizeClass }: { product: MenuProduct; sizeClass: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={`flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100 ${sizeClass}`}>
      {product.hasImage && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/self-order/image/${product.id}${product.imageVersion ? `?v=${product.imageVersion}` : ""}`}
          alt={product.name}
          loading="lazy"
          decoding="async"
          onError={() => setBroken(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="px-1 text-center text-[10px] text-slate-400">Foto menu</span>
      )}
    </div>
  );
}

// Harga besar biru = payPrice; promo coret sebaris (originalPrice);
// diskon otomatis Harga UP: harga UP coret abu di bawahnya.
function PriceBlock({ product, extra = 0, big = false }: { product: MenuProduct; extra?: number; big?: boolean }) {
  const pay = product.payPrice + extra;
  const upStrike = upStrikePrice(product) + extra;
  return (
    <>
      <span className={`block font-extrabold text-[#1d4ed8] ${big ? "text-[17px]" : "text-[15px]"}`}>
        {fmtRp(pay)}
        {product.hasPromoStrike && product.originalPrice + extra > pay && (
          <span className="text-[11px] font-normal text-slate-400 line-through">
            {" "}
            {fmtRp(product.originalPrice + extra)}
          </span>
        )}
      </span>
      {product.autoDiscountRp > 0 && upStrike > pay && (
        <span className="block text-[11px] text-slate-400 line-through">{fmtRp(upStrike)}</span>
      )}
    </>
  );
}

export function SelfOrderClient() {
  const [menu, setMenu] = useState<MenuPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [view, setView] = useState<View>("menu");
  const [search, setSearch] = useState("");
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [cart, setCart] = useState<CartLine[]>([]);

  // Popup "Tambahkan Menu"
  const [popupProduct, setPopupProduct] = useState<MenuProduct | null>(null);
  const [popupQty, setPopupQty] = useState(1);
  const [popupSelections, setPopupSelections] = useState<Record<string, string[]>>({});
  const [popupNote, setPopupNote] = useState("");
  const [popupError, setPopupError] = useState("");

  // Form tinjau pesanan (pickup: tanpa nomor meja)
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  // Catatan global untuk resto (opsional, maks 300 karakter).
  const [customerNote, setCustomerNote] = useState("");
  const [nameError, setNameError] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("KASIR");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [orderResult, setOrderResult] = useState<OrderResult | null>(null);

  const loadMenu = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      // TANPA no-store: hormati Cache-Control server (max-age=30,
      // stale-while-revalidate=120) supaya buka-tutup halaman menu
      // tidak menarik query menu penuh dari D1 tiap kali.
      const res = await fetch("/api/self-order/menu");
      const data = (await res.json().catch(() => null)) as MenuPayload | { error?: string } | null;
      if (!res.ok || !data || !("products" in data)) {
        throw new Error(
          data && "error" in data && data.error ? data.error : "Menu gagal dimuat. Coba lagi ya."
        );
      }
      setMenu(data);
      setPaymentMethod(data.qrisAvailable ? "QRIS" : "KASIR");
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Menu gagal dimuat. Coba lagi ya.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMenu();
  }, [loadMenu]);

  const filteredProducts = useMemo(() => {
    if (!menu) return [];
    const q = search.trim().toLowerCase();
    return menu.products.filter((p) => {
      if (activeCategory !== "all" && p.categoryId !== activeCategory) return false;
      if (q && !`${p.name} ${p.categoryName ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [menu, search, activeCategory]);

  const cartQty = cart.reduce((s, it) => s + it.qty, 0);
  const cartTotal = cart.reduce((s, it) => s + it.unitPayPrice * it.qty, 0);
  const qrisAvailable = menu?.qrisAvailable ?? false;
  const qrisBlocked = paymentMethod === "QRIS" && !qrisAvailable;

  function openPopup(product: MenuProduct) {
    setPopupProduct(product);
    setPopupQty(1);
    setPopupSelections({});
    setPopupNote("");
    setPopupError("");
  }

  function confirmPopup() {
    if (!popupProduct) return;
    const p = popupProduct;
    const groups = p.variantGroups ?? [];
    const missingRequired = groups.filter(
      (g) => g.required && (popupSelections[g.id] ?? []).length === 0
    );
    if (missingRequired.length > 0) {
      setPopupError(
        `Pilih variasi wajib terlebih dahulu: ${missingRequired.map((g) => g.name).join(", ")}.`
      );
      return;
    }
    const chosenOptions = groups.flatMap((g) => {
      const selIds = popupSelections[g.id] ?? [];
      return g.options.filter((o) => selIds.includes(o.id));
    });
    const extraPrice = chosenOptions.reduce((s, o) => s + (o.extraPrice || 0), 0);
    const note = popupNote.trim().replace(/\s+/g, " ") || undefined;
    const sortedIds = chosenOptions.map((o) => o.id).sort();
    const baseKey = sortedIds.length ? `${p.id}__${sortedIds.join(",")}` : p.id;
    const cartKey = note ? `${baseKey}__note:${encodeURIComponent(note.toLowerCase())}` : baseKey;
    const qty = Math.max(1, Math.floor(popupQty) || 1);

    setCart((prev) => {
      const existing = prev.find((it) => it.cartKey === cartKey);
      if (existing) {
        return prev.map((it) => (it.cartKey === cartKey ? { ...it, qty: it.qty + qty } : it));
      }
      return [
        ...prev,
        {
          cartKey,
          product: p,
          qty,
          unitPayPrice: p.payPrice + extraPrice,
          variantOptionIds: chosenOptions.map((o) => o.id),
          variantsLabel: chosenOptions.map((o) => o.name).join(", ") || undefined,
          note,
        },
      ];
    });
    setPopupProduct(null);
  }

  function changeLineQty(cartKey: string, delta: number) {
    setCart((prev) =>
      prev
        .map((it) => {
          if (it.cartKey !== cartKey) return it;
          const nextQty = it.qty + delta;
          return nextQty > 0 ? { ...it, qty: nextQty } : null;
        })
        .filter(Boolean) as CartLine[]
    );
  }

  async function submitOrder() {
    const name = customerName.trim();
    const phone = customerPhone.trim();
    const nextNameError = name ? "" : "Nama wajib diisi.";
    const nextPhoneError = validatePhone(phone);
    setNameError(nextNameError);
    setPhoneError(nextPhoneError);
    if (nextNameError || nextPhoneError) return;
    if (qrisBlocked) {
      setSubmitError("QRIS belum tersedia. Pilih Bayar di Kasir untuk melanjutkan.");
      return;
    }
    if (cart.length === 0) {
      setSubmitError("Keranjang masih kosong.");
      return;
    }
    setSubmitting(true);
    setSubmitError("");
    try {
      const res = await fetch("/api/self-order/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: name,
          customerPhone: phone,
          customerNote: customerNote.trim(),
          paymentMethod,
          items: cart.map((it) => ({
            productId: it.product.id,
            qty: it.qty,
            variantOptionIds: it.variantOptionIds,
            ...(it.note ? { note: it.note } : {}),
          })),
        }),
      });
      const data = (await res.json().catch(() => null)) as OrderResult | { error?: string } | null;
      if (!res.ok || !data || !("queueNo" in data)) {
        throw new Error(
          data && "error" in data && data.error
            ? data.error
            : "Pesanan gagal dikirim. Coba lagi ya."
        );
      }
      setOrderResult(data);
      setView("success");
      window.scrollTo({ top: 0 });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Pesanan gagal dikirim. Coba lagi ya.");
    } finally {
      setSubmitting(false);
    }
  }

  function orderAgain() {
    setCart([]);
    setCustomerNote("");
    setOrderResult(null);
    setSubmitError("");
    setView("menu");
    window.scrollTo({ top: 0 });
    void loadMenu();
  }

  // Catatan global yang terkirim, untuk ditampilkan di layar sukses.
  const successNote = (orderResult?.customerNote ?? customerNote).trim();
  const company = menu?.company;
  const mapsUrl = company?.mapsUrl || mapsSearchUrl(company?.name, company?.address);

  return (
    <div className="min-h-dvh bg-[#eef2ff] text-slate-900">
      <div className="mx-auto w-full max-w-[560px]">
        {/* ---------- Header toko ---------- */}
        <header className="bg-[#1d4ed8] px-4 pb-5 pt-[calc(1rem+env(safe-area-inset-top))] text-white">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="flex items-center gap-2 text-xl font-extrabold leading-tight">
                <Store size={22} className="shrink-0" />
                <span className="truncate">{company?.name || "Pesan Menu"}</span>
              </h1>
              {company?.address && (
                <p className="mt-1.5 flex items-start gap-1.5 text-[13px] leading-snug text-blue-100">
                  <MapPin size={14} className="mt-0.5 shrink-0" />
                  <span>{company.address}</span>
                </p>
              )}
              {company?.phone && (
                <p className="mt-1 flex items-center gap-1.5 text-[13px] text-blue-100">
                  <Phone size={14} className="shrink-0" />
                  <span>{company.phone}</span>
                </p>
              )}
              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1.5 inline-flex items-center gap-1.5 text-[13px] font-bold text-white underline decoration-blue-300 underline-offset-2"
                >
                  <Navigation size={14} className="shrink-0" />
                  Petunjuk Arah
                </a>
              )}
            </div>
          </div>
          <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[12px] font-extrabold text-[#1d4ed8]">
            <ShoppingCart size={13} /> Pickup — Ambil di Kasir
          </span>
        </header>

        {/* ---------- Layar sukses ---------- */}
        {view === "success" && orderResult ? (
          <main className="px-4 py-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            <section className="rounded-3xl bg-white p-5 text-center shadow-sm">
              <p className="text-sm font-bold text-slate-500">Pesanan terkirim</p>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-slate-600">
                Pesananmu sedang{" "}
                <span className="font-extrabold text-slate-900">
                  menunggu konfirmasi kasir
                </span>
                . Pantau WhatsApp kamu ya — kasir akan mengabari saat pesanan
                diterima, siap diambil, dan selesai.
              </p>
              <p className="mt-1 text-[13px] font-semibold uppercase tracking-wide text-slate-400">
                Nomor Antrian
              </p>
              <p className="text-6xl font-extrabold leading-tight text-[#1d4ed8]">
                {orderResult.queueNo}
              </p>
              <p className="mt-1 text-[15px] font-bold text-slate-800">
                Tunjukkan nomor ini saat ambil di kasir
              </p>
              <div className="mt-4 space-y-1 rounded-2xl bg-[#eef2ff] px-4 py-3 text-left text-sm">
                <p className="flex justify-between gap-3">
                  <span className="text-slate-500">Nama</span>
                  <span className="font-bold text-slate-900">{customerName.trim()}</span>
                </p>
                <p className="flex justify-between gap-3">
                  <span className="text-slate-500">Nomor Telepon</span>
                  <span className="font-bold text-slate-900">{customerPhone.trim()}</span>
                </p>
                <p className="flex justify-between gap-3">
                  <span className="text-slate-500">Total</span>
                  <span className="font-extrabold text-[#1d4ed8]">{fmtRp(orderResult.total)}</span>
                </p>
                {successNote && (
                  <p className="flex justify-between gap-3">
                    <span className="shrink-0 text-slate-500">Catatan</span>
                    <span className="min-w-0 break-words text-right font-bold text-slate-900">
                      {successNote}
                    </span>
                  </p>
                )}
              </div>

              {orderResult.paymentMethod === "QRIS" && orderResult.qrisAvailable ? (
                <div className="mt-5">
                  <p className="text-sm font-bold text-slate-800">Bayar dengan QRIS</p>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/api/self-order/qris-image"
                    alt="Kode QRIS toko"
                    className="mx-auto mt-3 w-full max-w-[280px] rounded-2xl border border-slate-200 object-contain"
                  />
                  <p className="mt-3 text-sm text-slate-600">
                    Kalau belum bayar, scan dan bayar persis{" "}
                    <span className="font-extrabold text-slate-900">{fmtRp(orderResult.total)}</span>
                    . Kasir akan mengecek mutasi pembayaranmu, lalu mengonfirmasi
                    pesanan nomor{" "}
                    <span className="font-extrabold text-slate-900">{orderResult.queueNo}</span>{" "}
                    lewat WhatsApp.
                  </p>
                </div>
              ) : (
                <p className="mt-5 text-sm leading-relaxed text-slate-600">
                  Nanti setelah pesanan siap, bayar di kasir sebesar{" "}
                  <span className="font-extrabold text-slate-900">{fmtRp(orderResult.total)}</span>{" "}
                  (tunai atau QRIS) sambil menyebutkan nomor antrian{" "}
                  <span className="font-extrabold text-slate-900">{orderResult.queueNo}</span>, lalu
                  ambil pesananmu di kasir.
                </p>
              )}

              {(company?.address || mapsUrl) && (
                <div className="mt-5 rounded-2xl border border-slate-200 px-4 py-3 text-left">
                  <p className="flex items-start gap-1.5 text-sm font-bold text-slate-800">
                    <MapPin size={16} className="mt-0.5 shrink-0 text-[#1d4ed8]" />
                    <span>Ambil pesanan di {company?.name || "resto"}</span>
                  </p>
                  {company?.address && (
                    <p className="mt-1 pl-[22px] text-sm leading-snug text-slate-600">
                      {company.address}
                    </p>
                  )}
                  {mapsUrl && (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border-2 border-[#1d4ed8] py-3 text-[15px] font-extrabold text-[#1d4ed8] active:bg-[#dbeafe]"
                    >
                      <Navigation size={17} />
                      Petunjuk Arah
                    </a>
                  )}
                </div>
              )}

              {orderResult.trackingToken && (
                <a
                  href={`${WORKER_ORIGIN}/tracking/${orderResult.trackingToken}`}
                  className="mt-6 flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#1d4ed8] py-3.5 text-[15px] font-extrabold text-white active:bg-[#1e40af]"
                >
                  <Navigation size={17} />
                  Lacak Pesanan
                </a>
              )}

              <button
                type="button"
                onClick={orderAgain}
                className={
                  orderResult.trackingToken
                    ? "mt-3 w-full rounded-xl border-2 border-[#1d4ed8] py-3.5 text-[15px] font-extrabold text-[#1d4ed8] active:bg-[#dbeafe]"
                    : "mt-6 w-full rounded-xl bg-[#1d4ed8] py-3.5 text-[15px] font-extrabold text-white active:bg-[#1e40af]"
                }
              >
                Pesan Lagi
              </button>
            </section>
          </main>
        ) : view === "review" ? (
          /* ---------- Tinjau Pesanan ---------- */
          <main className="px-4 py-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Kembali ke menu"
                onClick={() => setView("menu")}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm"
              >
                <ArrowLeft size={20} />
              </button>
              <h2 className="text-lg font-extrabold">Tinjau Pesanan</h2>
            </div>
            <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#dbeafe] px-3 py-1 text-[12px] font-extrabold text-[#1d4ed8]">
              <ShoppingCart size={13} /> Pickup — Ambil di Kasir
            </span>

            {cart.length === 0 ? (
              <section className="mt-4 rounded-3xl bg-white p-6 text-center shadow-sm">
                <p className="font-bold text-slate-800">Keranjang masih kosong</p>
                <p className="mt-1 text-sm text-slate-500">Pilih menu dulu ya.</p>
                <button
                  type="button"
                  onClick={() => setView("menu")}
                  className="mt-4 w-full rounded-xl bg-[#1d4ed8] py-3 text-[15px] font-extrabold text-white active:bg-[#1e40af]"
                >
                  Lihat Menu
                </button>
              </section>
            ) : (
              <>
                <section className="mt-4 overflow-hidden rounded-3xl bg-white shadow-sm">
                  {cart.map((it) => (
                    <div key={it.cartKey} className="border-b border-slate-100 p-3.5 last:border-b-0">
                      <div className="flex items-start gap-3">
                        <ProductPhoto product={it.product} sizeClass="h-14 w-14" />
                        <div className="min-w-0 flex-1">
                          <h3 className="line-clamp-2 text-[15px] font-extrabold leading-tight">
                            {it.product.name}
                          </h3>
                          {it.variantsLabel && (
                            <p className="mt-0.5 text-[12px] font-semibold text-purple-600">
                              {it.variantsLabel}
                            </p>
                          )}
                          {it.note && (
                            <p className="mt-0.5 text-[12px] italic text-slate-500">
                              Catatan: {it.note}
                            </p>
                          )}
                          <p className="mt-1 text-[13px] text-slate-500">
                            {fmtRp(it.unitPayPrice)} / item
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label={`Hapus ${it.product.name}`}
                          onClick={() => setCart((prev) => prev.filter((x) => x.cartKey !== it.cartKey))}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-rose-600 active:bg-rose-50"
                        >
                          <Trash2 size={18} />
                        </button>
                      </div>
                      <div className="mt-2.5 flex items-center justify-between">
                        <div className="flex items-center gap-1 rounded-full bg-[#dbeafe] p-1">
                          <button
                            type="button"
                            aria-label={`Kurangi ${it.product.name}`}
                            disabled={it.qty <= 1}
                            onClick={() => changeLineQty(it.cartKey, -1)}
                            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#eff6ff] text-[#2563eb] disabled:opacity-40"
                          >
                            <Minus size={18} />
                          </button>
                          <span className="min-w-6 text-center text-[15px] font-extrabold">{it.qty}</span>
                          <button
                            type="button"
                            aria-label={`Tambah ${it.product.name}`}
                            onClick={() => changeLineQty(it.cartKey, 1)}
                            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1d4ed8] text-white"
                          >
                            <Plus size={18} />
                          </button>
                        </div>
                        <span className="text-[15px] font-extrabold text-[#1d4ed8]">
                          {fmtRp(it.unitPayPrice * it.qty)}
                        </span>
                      </div>
                    </div>
                  ))}
                  <div className="flex items-center justify-between bg-[#eef2ff] px-4 py-3.5">
                    <span className="text-sm font-bold text-slate-700">
                      Total ({cartQty} item)
                    </span>
                    <span className="text-lg font-extrabold text-[#1d4ed8]">{fmtRp(cartTotal)}</span>
                  </div>
                </section>

                <section className="mt-4 rounded-3xl bg-white p-4 shadow-sm">
                  <h3 className="text-[15px] font-extrabold">Data Pemesan</h3>
                  <label className="mt-3 block">
                    <span className="text-[13px] font-bold text-slate-700">
                      Nama <span className="text-rose-600">*</span>
                    </span>
                    <input
                      type="text"
                      value={customerName}
                      autoComplete="name"
                      maxLength={100}
                      onChange={(e) => {
                        setCustomerName(e.target.value);
                        if (nameError) setNameError("");
                      }}
                      placeholder="Nama kamu"
                      aria-invalid={Boolean(nameError)}
                      className={`mt-1.5 w-full rounded-xl border px-3.5 py-3 text-[15px] outline-none placeholder:text-slate-400 focus:border-[#1d4ed8] ${
                        nameError ? "border-rose-400 bg-rose-50" : "border-slate-200"
                      }`}
                    />
                    {nameError && (
                      <span role="alert" className="mt-1.5 block text-[13px] font-medium text-rose-600">
                        {nameError}
                      </span>
                    )}
                  </label>
                  <label className="mt-3.5 block">
                    <span className="text-[13px] font-bold text-slate-700">
                      Nomor Telepon / WhatsApp <span className="text-rose-600">*</span>
                    </span>
                    <input
                      type="tel"
                      inputMode="tel"
                      value={customerPhone}
                      autoComplete="tel"
                      maxLength={20}
                      onChange={(e) => {
                        setCustomerPhone(e.target.value);
                        if (phoneError) setPhoneError("");
                      }}
                      placeholder="08xxxxxxxxxx"
                      aria-invalid={Boolean(phoneError)}
                      className={`mt-1.5 w-full rounded-xl border px-3.5 py-3 text-[15px] outline-none placeholder:text-slate-400 focus:border-[#1d4ed8] ${
                        phoneError ? "border-rose-400 bg-rose-50" : "border-slate-200"
                      }`}
                    />
                    {phoneError && (
                      <span role="alert" className="mt-1.5 block text-[13px] font-medium text-rose-600">
                        {phoneError}
                      </span>
                    )}
                  </label>
                  <label className="mt-3.5 block">
                    <span className="text-[13px] font-bold text-slate-700">
                      Catatan untuk resto (opsional)
                    </span>
                    <textarea
                      value={customerNote}
                      maxLength={300}
                      rows={3}
                      onChange={(e) => setCustomerNote(e.target.value)}
                      placeholder="Contoh: tidak pakai sendok, parkir di depan"
                      aria-label="Catatan untuk resto (opsional)"
                      className="mt-1.5 w-full resize-none rounded-xl border border-slate-200 px-3.5 py-3 text-[15px] outline-none placeholder:text-slate-400 focus:border-[#1d4ed8]"
                    />
                    <span className="mt-1 block text-right text-[11px] text-slate-400">
                      {customerNote.length}/300
                    </span>
                  </label>
                </section>

                <section className="mt-4 rounded-3xl bg-white p-4 shadow-sm">
                  <h3 className="text-[15px] font-extrabold">Cara Bayar</h3>
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      aria-pressed={paymentMethod === "QRIS"}
                      onClick={() => {
                        setPaymentMethod("QRIS");
                        setSubmitError("");
                      }}
                      className={`rounded-2xl border-2 p-3.5 text-left ${
                        paymentMethod === "QRIS"
                          ? "border-[#1d4ed8] bg-[#eff6ff]"
                          : "border-slate-200 bg-white"
                      }`}
                    >
                      <QrCode size={24} className="text-[#1d4ed8]" />
                      <span className="mt-2 block text-[15px] font-extrabold">QRIS</span>
                      <span className="mt-0.5 block text-[12px] leading-snug text-slate-500">
                        {qrisAvailable ? "Scan QR, bayar di muka" : "Belum tersedia"}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={paymentMethod === "KASIR"}
                      onClick={() => {
                        setPaymentMethod("KASIR");
                        setSubmitError("");
                      }}
                      className={`rounded-2xl border-2 p-3.5 text-left ${
                        paymentMethod === "KASIR"
                          ? "border-[#1d4ed8] bg-[#eff6ff]"
                          : "border-slate-200 bg-white"
                      }`}
                    >
                      <Banknote size={24} className="text-[#1d4ed8]" />
                      <span className="mt-2 block text-[15px] font-extrabold">Bayar di Kasir</span>
                      <span className="mt-0.5 block text-[12px] leading-snug text-slate-500">
                        Bayar saat ambil pesanan
                      </span>
                    </button>
                  </div>
                  {qrisBlocked && (
                    <p
                      role="alert"
                      className="mt-3 rounded-xl bg-amber-50 px-3.5 py-3 text-[13px] font-medium leading-relaxed text-amber-800"
                    >
                      QRIS belum tersedia di toko ini. Silakan pilih{" "}
                      <span className="font-extrabold">Bayar di Kasir</span> untuk melanjutkan
                      pesanan.
                    </p>
                  )}
                </section>

                {paymentMethod === "QRIS" && qrisAvailable && (
                  <section className="mt-4 rounded-3xl bg-white p-4 text-center shadow-sm">
                    <p className="text-sm font-extrabold text-slate-800">
                      Bayar dulu dengan QRIS
                    </p>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/api/self-order/qris-image"
                      alt="Kode QRIS toko"
                      className="mx-auto mt-3 w-full max-w-[280px] rounded-2xl border border-slate-200 object-contain"
                    />
                    <p className="mt-3 text-sm text-slate-600">
                      Scan dan bayar persis{" "}
                      <span className="font-extrabold text-slate-900">
                        {fmtRp(cartTotal)}
                      </span>
                      , lalu tekan Kirim Pesanan. Kasir akan mengecek mutasi
                      dan mengonfirmasi lewat WhatsApp.
                    </p>
                  </section>
                )}

                {submitError && (
                  <p
                    role="alert"
                    className="mt-4 rounded-xl bg-rose-50 px-3.5 py-3 text-sm font-medium text-rose-700"
                  >
                    {submitError}
                  </p>
                )}
                <button
                  type="button"
                  disabled={submitting || qrisBlocked}
                  onClick={() => void submitOrder()}
                  className="mt-4 w-full rounded-xl bg-[#1d4ed8] py-3.5 text-[15px] font-extrabold text-white active:bg-[#1e40af] disabled:opacity-50"
                >
                  {submitting ? "Mengirim pesanan..." : `Kirim Pesanan - ${fmtRp(cartTotal)}`}
                </button>
              </>
            )}
          </main>
        ) : (
          /* ---------- Daftar menu ---------- */
          <main className="pb-28">
            <div className="sticky top-0 z-30 bg-[#eef2ff]/95 px-4 pb-2 pt-3 backdrop-blur">
              <label className="flex items-center gap-2.5 rounded-full bg-white px-4 py-3 shadow-sm">
                <Search size={19} className="shrink-0 text-slate-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari menu..."
                  aria-label="Cari menu"
                  className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-slate-400"
                />
                {search && (
                  <button
                    type="button"
                    aria-label="Hapus pencarian"
                    onClick={() => setSearch("")}
                    className="shrink-0 text-slate-400"
                  >
                    <X size={18} />
                  </button>
                )}
              </label>
              {menu && menu.categories.length > 0 && (
                <div className="-mx-4 mt-2.5 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {[{ id: "all", name: "Semua" }, ...menu.categories].map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={activeCategory === c.id}
                      onClick={() => setActiveCategory(c.id)}
                      className={`shrink-0 rounded-full px-4 py-2 text-sm font-extrabold ${
                        activeCategory === c.id
                          ? "bg-[#1d4ed8] text-white"
                          : "bg-white text-slate-600 shadow-sm"
                      }`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="px-4">
              {loading ? (
                <div aria-label="Memuat menu" className="overflow-hidden rounded-3xl bg-white">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <div key={i} className="flex items-center gap-3 border-b border-slate-100 p-3 last:border-b-0">
                      <div className="h-[72px] w-[72px] shrink-0 animate-pulse rounded-xl bg-slate-200" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 w-2/3 animate-pulse rounded bg-slate-200" />
                        <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200" />
                      </div>
                      <div className="h-9 w-24 shrink-0 animate-pulse rounded-full bg-slate-200" />
                    </div>
                  ))}
                </div>
              ) : loadError ? (
                <section className="rounded-3xl bg-white p-6 text-center shadow-sm">
                  <p className="font-bold text-slate-800">Menu gagal dimuat</p>
                  <p className="mt-1 text-sm text-slate-500">{loadError}</p>
                  <button
                    type="button"
                    onClick={() => void loadMenu()}
                    className="mt-4 w-full rounded-xl bg-[#1d4ed8] py-3 text-[15px] font-extrabold text-white active:bg-[#1e40af]"
                  >
                    Coba Lagi
                  </button>
                </section>
              ) : !menu || menu.products.length === 0 ? (
                <section className="rounded-3xl bg-white p-6 text-center shadow-sm">
                  <p className="font-bold text-slate-800">Menu belum tersedia</p>
                  <p className="mt-1 text-sm text-slate-500">
                    Belum ada menu yang bisa dipesan saat ini.
                  </p>
                </section>
              ) : filteredProducts.length === 0 ? (
                <section className="rounded-3xl bg-white p-6 text-center shadow-sm">
                  <p className="font-bold text-slate-800">Menu tidak ditemukan</p>
                  <p className="mt-1 text-sm text-slate-500">
                    Coba kata kunci atau kategori lain ya.
                  </p>
                </section>
              ) : (
                <div className="overflow-hidden rounded-3xl bg-white shadow-sm">
                  {filteredProducts.map((p) => {
                    const lines = cart.filter((it) => it.product.id === p.id);
                    const inCartQty = lines.reduce((s, it) => s + it.qty, 0);
                    return (
                      <div
                        key={p.id}
                        onClick={() => openPopup(p)}
                        className="flex cursor-pointer select-none items-center gap-3 border-b border-slate-100 p-3 last:border-b-0 active:bg-slate-50"
                      >
                        <ProductPhoto product={p} sizeClass="h-[72px] w-[72px]" />
                        <div className="min-w-0 flex-1">
                          <h3 className="line-clamp-2 text-base font-extrabold leading-tight">
                            {p.name}
                          </h3>
                          <span className="mt-1 block">
                            <PriceBlock product={p} />
                          </span>
                        </div>
                        {inCartQty === 0 ? (
                          <button
                            type="button"
                            aria-label={`Tambah ${p.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openPopup(p);
                            }}
                            className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#dbeafe] px-3.5 py-[9px] text-sm font-extrabold text-[#2563eb]"
                          >
                            <ShoppingCart size={16} /> Tambah
                          </button>
                        ) : (
                          <div
                            className="flex shrink-0 items-center gap-1 rounded-full bg-[#dbeafe] p-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              aria-label={`Kurangi ${p.name}`}
                              onClick={() => lines[0] && changeLineQty(lines[0].cartKey, -1)}
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#eff6ff] text-[#2563eb]"
                            >
                              <Minus size={18} />
                            </button>
                            <span className="min-w-6 text-center text-[15px] font-extrabold">
                              {inCartQty}
                            </span>
                            <button
                              type="button"
                              aria-label={`Tambah ${p.name}`}
                              onClick={() => openPopup(p)}
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1d4ed8] text-white"
                            >
                              <Plus size={18} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </main>
        )}
      </div>

      {/* ---------- Bar keranjang bawah ---------- */}
      {view === "menu" && cartQty > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => {
              setView("review");
              window.scrollTo({ top: 0 });
            }}
            className="mx-auto flex w-full max-w-[528px] items-center justify-between rounded-2xl bg-[#1d4ed8] px-5 py-4 text-white shadow-xl active:bg-[#1e40af]"
          >
            <span className="flex items-center gap-2 text-[15px] font-extrabold">
              <ShoppingCart size={19} />
              {cartQty} item
            </span>
            <span className="text-[15px] font-extrabold">Tinjau Pesanan · {fmtRp(cartTotal)}</span>
          </button>
        </div>
      )}

      {/* ---------- Popup Tambahkan Menu (bottom-sheet ala ShopeeFood) ---------- */}
      {popupProduct &&
        (() => {
          const groups = popupProduct.variantGroups ?? [];
          const chosenExtraPrice = groups.reduce((sum, g) => {
            const selIds = popupSelections[g.id] ?? [];
            return (
              sum + g.options.filter((o) => selIds.includes(o.id)).reduce((acc, o) => acc + (o.extraPrice || 0), 0)
            );
          }, 0);
          const toggleOption = (g: VariantGroup, optId: string, sel: boolean) => {
            setPopupError("");
            setPopupSelections((prev) => {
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
            <div
              className="fixed inset-0 z-50 flex items-end justify-center bg-[rgba(15,23,42,0.55)]"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setPopupProduct(null);
              }}
            >
              <div className="flex max-h-[92dvh] w-full max-w-[560px] flex-col overflow-hidden rounded-t-[20px] bg-white shadow-2xl">
                <div className="relative shrink-0 px-4 py-4">
                  <h3 className="text-center text-[17px] font-extrabold">Tambahkan Menu</h3>
                  <button
                    type="button"
                    aria-label="Tutup"
                    onClick={() => setPopupProduct(null)}
                    className="absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center text-slate-700"
                  >
                    <X size={22} />
                  </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                  <div className="flex items-center gap-3 px-4 pb-4">
                    <ProductPhoto product={popupProduct} sizeClass="h-[72px] w-[72px]" />
                    <div className="min-w-0 flex-1">
                      <h4 className="line-clamp-2 text-base font-extrabold leading-tight">
                        {popupProduct.name}
                      </h4>
                      <span className="mt-1.5 block">
                        <PriceBlock product={popupProduct} extra={chosenExtraPrice} big />
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <button
                        type="button"
                        aria-label="Kurangi jumlah"
                        disabled={popupQty <= 1}
                        onClick={() => setPopupQty((q) => Math.max(1, q - 1))}
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-300 text-slate-600 disabled:opacity-40"
                      >
                        <Minus size={18} />
                      </button>
                      <span className="min-w-5 text-center text-[15px] font-extrabold">{popupQty}</span>
                      <button
                        type="button"
                        aria-label="Tambah jumlah"
                        onClick={() => setPopupQty((q) => q + 1)}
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
                          {g.required && <span className="text-rose-600"> *</span>}
                        </span>
                      </div>
                      <div>
                        {g.options.map((opt) => {
                          const sel = (popupSelections[g.id] ?? []).includes(opt.id);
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
                                <span className="mt-0.5 block text-[13px] text-slate-500">
                                  {fmtRp(opt.extraPrice || 0)}
                                </span>
                              </span>
                              <span
                                className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[4px] border ${
                                  sel
                                    ? "border-[#1d4ed8] bg-[#1d4ed8] text-white"
                                    : "border-slate-300 bg-white text-transparent"
                                }`}
                              >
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
                      value={popupNote}
                      maxLength={200}
                      onChange={(e) => setPopupNote(e.target.value)}
                      placeholder="Catatan untuk Restoran"
                      aria-label="Catatan untuk Restoran"
                      className="min-w-0 flex-1 bg-transparent text-[15px] text-slate-800 outline-none placeholder:text-slate-400"
                    />
                  </label>
                  {popupError && (
                    <p
                      role="alert"
                      className="mx-4 mb-3 rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                    >
                      {popupError}
                    </p>
                  )}
                </div>
                <div className="shrink-0 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3">
                  <button
                    type="button"
                    onClick={confirmPopup}
                    className="w-full rounded-xl bg-[#1d4ed8] py-3.5 text-[15px] font-extrabold text-white active:bg-[#1e40af]"
                  >
                    Masukkan ke Keranjang - {fmtRp((popupProduct.payPrice + chosenExtraPrice) * popupQty)}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
}
