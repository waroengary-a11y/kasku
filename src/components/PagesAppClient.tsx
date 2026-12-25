"use client";

// Pembungkus client halaman app versi statis (Cloudflare Pages,
// migrasi tahap 2). Menggantikan pembungkus SSR halaman Worker:
// data awal diambil dari GET /api/app/bootstrap?screen=... (Worker,
// same-origin lewat route <host>/api/*), lalu komponen layar yang
// SAMA PERSIS dengan app Worker dirender (PosClient,
// PesananMasukClient, CashierDashboardClient/DashboardClient) —
// tampilan web mobile tetap 100% sama, nav kasir dari
// EmployeeNavigationProvider di layout.

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { PosClient } from "@/components/PosClient";
import { PesananMasukClient } from "@/components/PesananMasukClient";
import { AppShell, getBreadcrumbTrail } from "@/components/AppShell";
import { AppLoadingContent } from "@/components/AppLoadingContent";
import { CashierDashboardLoading } from "@/components/DashboardLoading";
import Link from "next/link";
import { CashierShell } from "@/components/CashierShell";
import {
  CashierDashboardClient,
  type CashierDashboardPayload,
} from "@/components/CashierDashboardClient";
import { DashboardClient, type DashboardPayload } from "@/components/DashboardClient";
import { PurchasesClient } from "@/components/PurchasesClient";
import { ExpensesClient } from "@/components/ExpensesClient";
import { SalesClient } from "@/components/SalesClient";
import { OverviewClient } from "@/components/OverviewClient";
import { DocumentFlowClient } from "@/components/DocumentFlowClient";
import { DocumentFlowFormClient, type FlowFormOptions } from "@/components/DocumentFlowFormClient";
import { DocumentFlowDetailClient } from "@/components/DocumentFlowDetailClient";
import type { FlowKind } from "@/lib/document-flow-core";
import type { FlowDoc, FlowDocDetail } from "@/lib/document-flow-core";
import type { OverviewData } from "@/lib/overview-core";
import { WorkforceModuleClient } from "@/components/WorkforceModuleClient";
import { BillFormClient } from "@/components/BillFormClient";
import { BillDetailClient } from "@/components/BillDetailClient";
import { ExpenseFormClient } from "@/components/ExpenseFormClient";
import { ExpenseDetailClient } from "@/components/ExpenseDetailClient";
import { InvoiceFormClient } from "@/components/InvoiceFormClient";
import { InvoiceDetailClient } from "@/components/InvoiceDetailClient";
import type { ChannelId, ChannelSettingsPayload } from "@/lib/channel-settings";
import { ReportsClient } from "@/components/ReportsClient";
import { PembelianPerItemClient } from "@/components/PembelianPerItemClient";
import { PembelianPerVendorClient } from "@/components/PembelianPerVendorClient";
import { PenjualanPerItemClient } from "@/components/PenjualanPerItemClient";
import { PenjualanPerPelangganClient } from "@/components/PenjualanPerPelangganClient";
import { ProductsClient } from "@/components/ProductsClient";
import { PusatHargaClient } from "@/components/PusatHargaClient";
import { ResepClient } from "@/components/ResepClient";
import { SettingsClient } from "@/components/SettingsClient";
import { ChannelSettingsClient } from "@/components/ChannelSettingsClient";
import { PaymentMappingClient } from "@/components/PaymentMappingClient";
import { EmployeesClient } from "@/components/EmployeesClient";
import { ContactsClient } from "@/components/ContactsClient";
import { InventoryClient } from "@/components/InventoryClient";
import { CashBankClient } from "@/components/CashBankClient";
import { CashAccountDetailClient } from "@/components/CashAccountDetailClient";
import { JournalsClient } from "@/components/JournalsClient";
import { KonversiClient } from "@/components/KonversiClient";
import { CompaniesClient } from "@/components/CompaniesClient";
import { AccountsClient } from "@/components/AccountsClient";
import {
  bootstrapCacheKey,
  bootstrapFailureBackoffActive,
  clearBootstrapCache,
  dedupeBootstrapFetch,
  getAnyBootstrapBase,
  getBootstrapCache,
  installBootstrapCacheInvalidation,
  isBootstrapCacheFresh,
  noteBootstrapFailure,
  setBootstrapCache,
} from "@/lib/pages-bootstrap-cache";

type Screen =
  | "kasir"
  | "pesanan-masuk"
  | "home"
  | "pembelian"
  | "pembelian-overview"
  | "pembelian-buat"
  | "pembelian-detail"
  | "pembelian-edit"
  | "biaya"
  | "biaya-buat"
  | "biaya-detail"
  | "biaya-edit"
  | "penjualan"
  | "penjualan-overview"
  | "penjualan-buat"
  | "penjualan-detail"
  | "penjualan-edit"
  | "kehadiran"
  | "riwayat-shift"
  | "laporan"
  | "laporan-pembelian-per-item"
  | "laporan-pembelian-per-vendor"
  | "laporan-penjualan-per-item"
  | "laporan-penjualan-per-pelanggan"
  | "produk"
  | "pusat-harga"
  | "resep"
  | "pengaturan"
  | "pengaturan-promo"
  | "pengaturan-pemetaan-pembayaran"
  | "pengaturan-karyawan"
  | "kontak"
  | "inventori"
  | "kas-bank"
  | "kas-bank-detail"
  | "jurnal"
  | "konversi"
  | "perusahaan"
  | "akun"
  | "penggajian"
  | "dokumen-penawaran"
  | "dokumen-penawaran-buat"
  | "dokumen-penawaran-detail"
  | "dokumen-penawaran-edit"
  | "dokumen-pemesanan"
  | "dokumen-pemesanan-buat"
  | "dokumen-pemesanan-detail"
  | "dokumen-pemesanan-edit"
  | "dokumen-pengiriman"
  | "dokumen-pengiriman-buat"
  | "dokumen-pengiriman-detail"
  | "dokumen-pengiriman-edit"
  | "dokumen-pesanan-pembelian"
  | "dokumen-pesanan-pembelian-buat"
  | "dokumen-pesanan-pembelian-detail"
  | "dokumen-pesanan-pembelian-edit"
  | "dokumen-pengiriman-pembelian"
  | "dokumen-pengiriman-pembelian-buat"
  | "dokumen-pengiriman-pembelian-detail"
  | "dokumen-pengiriman-pembelian-edit";

// Rute yang sudah statis di Pages. redirectTo izin dari server yang
// belum migrasi tidak diikuti (akan 404); tampilkan pesan jujur.
const MIGRATED_PATHS = new Set([
  "/",
  "/login",
  "/daftar",
  "/home",
  "/kasir",
  "/pesanan-masuk",
  "/pembelian",
  "/pembelian/overview",
  "/biaya",
  "/penjualan",
  "/penjualan/overview",
  "/kehadiran",
  "/riwayat-shift",
  "/laporan",
  "/laporan/pembelian-per-item",
  "/laporan/pembelian-per-vendor",
  "/laporan/penjualan-per-item",
  "/laporan/penjualan-per-pelanggan",
  "/produk",
  "/pusat-harga",
  "/resep",
  "/pengaturan",
  "/pengaturan/promo",
  "/pengaturan/pemetaan-pembayaran",
  "/pengaturan/karyawan",
  "/kontak",
  "/inventori",
  "/kas-bank",
  "/jurnal",
  "/konversi",
  "/perusahaan",
  "/akun",
  "/penggajian",
  "/penjualan/penawaran",
  "/penjualan/pemesanan",
  "/penjualan/pengiriman",
  "/pembelian/pesanan",
  "/pembelian/pengiriman",
]);

interface BootstrapBase {
  screen?: string;
  user: { userId: string; name: string; email: string };
  company: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    isDemo: boolean;
  };
  isOwner: boolean;
  permissions: string;
}

type LoadState<T> =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: T; stale?: boolean };

// Sesudah mount pertama, navigasi client berikutnya boleh membaca
// cache sinkron saat render (tanpa skeleton sekejap). Render pertama
// tetap loading agar cocok dengan HTML statis hasil prerender.
let bootstrapClientMounted = false;

function notifyBootstrapCache(text: string | null, error = false) {
  try {
    window.dispatchEvent(new CustomEvent("kasku:bootstrap-cache", { detail: { text, error } }));
  } catch { /* abaikan */ }
}

function useBootstrap<T extends BootstrapBase>(screen: Screen, id?: string) {
  const router = useRouter();
  const pathname = usePathname();
  const key = bootstrapCacheKey(screen, id);
  const [state, setState] = useState<LoadState<T>>(() => {
    if (!bootstrapClientMounted) return { status: "loading" };
    const cached = getBootstrapCache<T>(key);
    return cached
      ? { status: "ready", data: cached.data, stale: !isBootstrapCacheFresh(cached) }
      : { status: "loading" };
  });
  const [reloadKey, setReloadKey] = useState(0);
  const lastAttemptAtRef = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    bootstrapClientMounted = true;
    installBootstrapCacheInvalidation();
    let alive = true;

    const cached = getBootstrapCache<T>(key);
    if (cached) {
      // Render cache segera; skeleton hanya kunjungan pertama.
      setState({ status: "ready", data: cached.data, stale: !isBootstrapCacheFresh(cached) });
      if (isBootstrapCacheFresh(cached) && reloadKey === 0) {
        notifyBootstrapCache(null);
        return () => { alive = false; };
      }
      if (bootstrapFailureBackoffActive() && reloadKey === 0) {
        notifyBootstrapCache("Data mungkin belum terbaru. Server sedang penuh.", true);
        return () => { alive = false; };
      }
      notifyBootstrapCache("Memperbarui data…");
    } else if (stateRef.current.status !== "ready") {
      setState({ status: "loading" });
    }

    lastAttemptAtRef.current = Date.now();
    dedupeBootstrapFetch(key, async () => {
      const res = await fetch(
        `/api/app/bootstrap?screen=${screen}${id ? `&id=${encodeURIComponent(id)}` : ""}`,
        { cache: "no-store" }
      );
      const data = await res.json().catch(() => ({}));
      return { status: res.status, ok: res.ok, data, retryAfter: res.headers.get("retry-after") };
    })
      .then(({ status, ok, data, retryAfter }) => {
        if (!alive) return;
        if (status === 401 || status === 403) {
          // Sesi/izin berubah: cache akun lama tidak boleh tampil lagi.
          clearBootstrapCache();
          notifyBootstrapCache(null);
          if (status === 401) {
            router.replace("/login");
            return;
          }
          const target = typeof data.redirectTo === "string" ? data.redirectTo : "";
          const currentPath = (pathname || "").replace(/\/$/, "") || "/";
          if (MIGRATED_PATHS.has(target) && target !== currentPath) {
            router.replace(target);
            return;
          }
          setState({
            status: "error",
            message: data.error || "Akun ini tidak punya akses ke halaman ini.",
          });
          return;
        }
        if (!ok) {
          const retryAfterMs = Number(retryAfter) > 0 ? Number(retryAfter) * 1000 : 30_000;
          noteBootstrapFailure(status === 429 || status === 503 ? Math.max(15_000, retryAfterMs) : 10_000);
          const message =
            status === 404
              ? data.error || "Data tidak ditemukan."
              : status === 429 || status === 503
              ? "Server sedang penuh. Tunggu sebentar lalu coba lagi."
              : data.error || "Gagal memuat data. Periksa sinyal lalu coba lagi.";
          if (cached) {
            // Refresh latar gagal: data cache tetap tampil.
            notifyBootstrapCache("Data mungkin belum terbaru. Gagal memperbarui.", true);
          } else {
            setState({ status: "error", message });
          }
          return;
        }
        setBootstrapCache(key, data);
        notifyBootstrapCache(null);
        setState({ status: "ready", data: data as T, stale: false });
      })
      .catch(() => {
        if (!alive) return;
        noteBootstrapFailure(10_000);
        if (cached) {
          notifyBootstrapCache("Data mungkin belum terbaru. Periksa sinyal.", true);
        } else {
          setState({ status: "error", message: "Gagal memuat data. Periksa sinyal lalu coba lagi." });
        }
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, screen, id, reloadKey]);

  const retry = useCallback(() => {
    if (Date.now() - lastAttemptAtRef.current < 3000) return;
    // Dengan cache, Coba Lagi tidak mengosongkan layar.
    if (stateRef.current.status !== "ready") setState({ status: "loading" });
    setReloadKey((k) => k + 1);
  }, []);

  return { state, retry };
}

function LoadingScreen() {
  const pathname = usePathname() || "";
  const [base, setBase] = useState<BootstrapBase | null>(null);
  useEffect(() => {
    // Shell/sidebar dari base cache menu sebelumnya: pindah menu
    // tidak mengosongkan seluruh layar. Kasir/Pesanan/Beranda punya
    // shell sendiri, jadi tanpa AppShell di sana.
    if (/^\/(kasir|pesanan-masuk)(\/|$)/.test(pathname)) return;
    setBase(getAnyBootstrapBase<BootstrapBase>());
  }, [pathname]);
  // Kerangka berbentuk layar tujuan (judul/tombol/kontrol/kolom
  // asli), sama dengan loading Worker — bukan kotak generik.
  // Cache-first tetap: kunjungan kedua render data, tanpa kerangka.
  const isHome = /^\/home(\/|$)/.test(pathname);
  const frame =
    isHome && base && !base.isOwner ? <CashierDashboardLoading /> : <AppLoadingContent />;
  if (/^\/(kasir|pesanan-masuk)(\/|$)/.test(pathname)) return frame;
  if (isHome && base && !base.isOwner) return frame;
  if (isHome && !base) {
    return <div className="mx-auto w-full max-w-[1440px] lg:px-7 lg:py-6">{frame}</div>;
  }
  if (!base) {
    // Kunjungan pertama langsung ke menu ini: belum ada base untuk
    // sidebar, tapi breadcrumb + kerangka layar tetap benar.
    const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
    return (
      <div className="mx-auto w-full max-w-[1440px] px-4 py-5 lg:px-7 lg:py-6">
        <div className="kledo-breadcrumb hidden lg:flex print:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link prefetch={false} href="/home">Beranda</Link>
            {getBreadcrumbTrail(normalized).map((item) => (
              <span key={`${item.label}-${item.href ?? ""}`} className="flex min-w-0 items-center gap-2.5">
                <span>·</span>
                {item.href ? (
                  <Link prefetch={false} href={item.href}>{item.label}</Link>
                ) : (
                  <strong>{item.label}</strong>
                )}
              </span>
            ))}
          </div>
        </div>
        {frame}
      </div>
    );
  }
  return (
    <AppShell
      companyName={base.company.name}
      userName={base.user.name}
      isDemo={base.company.isDemo}
      isOwner={base.isOwner}
    >
      {frame}
    </AppShell>
  );
}

function ErrorScreen({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-3 px-4 pt-16 text-center">
      <p className="text-sm font-semibold text-slate-700">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-bold text-white active:scale-95"
      >
        Coba Lagi
      </button>
    </div>
  );
}

interface KasirBootstrap extends BootstrapBase {
  products: Array<{
    id: string;
    imageKey: string | null;
    sku: string;
    name: string;
    unit: string;
    sellPrice: number;
    buyPrice: number;
    categoryId: string | null;
    categoryName: string;
  }>;
  categories: Array<{ id: string; name: string }>;
  cashAccounts: Array<{ id: string; name: string; balance: number }>;
  channelSettings: ChannelSettingsPayload;
  allowedSalesChannels: ChannelId[];
}

export function KasirPagesClient() {
  const { state, retry } = useBootstrap<KasirBootstrap>("kasir");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  const data = state.data;
  return (
    <PosClient
      company={{
        id: data.company.id,
        name: data.company.name,
        address: data.company.address,
        phone: data.company.phone,
      }}
      products={data.products}
      categories={data.categories}
      cashAccounts={data.cashAccounts}
      initialChannelSettings={data.channelSettings}
      allowedSalesChannels={data.allowedSalesChannels}
      isOwner={data.isOwner}
      cashierId={data.user.userId}
      userName={data.user.name}
    />
  );
}

interface PesananBootstrap extends BootstrapBase {
  cashAccountIds: string[];
  tunaiMappingId?: string;
  qrisCashAccountId?: string;
  receiptStore: { name: string; address: string | null; phone: string | null };
}

export function PesananMasukPagesClient() {
  const { state, retry } = useBootstrap<PesananBootstrap>("pesanan-masuk");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  const data = state.data;
  return (
    <AppShell
      companyName={data.company.name}
      userName={data.user.name}
      isDemo={data.company.isDemo}
      isOwner={data.isOwner}
    >
      <div className="mx-auto w-full max-w-3xl pb-24 lg:pb-6">
        <PesananMasukClient
          isOwner={data.isOwner}
          cashAccountIds={data.cashAccountIds}
          tunaiMappingId={data.tunaiMappingId}
          qrisCashAccountId={data.qrisCashAccountId}
          receiptStore={data.receiptStore}
        />
      </div>
    </AppShell>
  );
}

// Beranda: kasir memakai angka GET /api/pos/home (sumber yang sama
// dengan Beranda APK), owner mobile GET /api/dashboard (4 widget),
// owner desktop GET /api/dashboard?view=desktop (9 field penuh).
// isMobileView dari UA server di bootstrap home, persis SSR.
interface HomeBootstrap extends BootstrapBase {
  isMobileView?: boolean;
}

export function HomePagesClient() {
  const { state, retry } = useBootstrap<HomeBootstrap>("home");
  const [payload, setPayload] = useState<
    | { kind: "kasir"; data: CashierDashboardPayload }
    | { kind: "owner"; data: DashboardPayload }
    | null
  >(null);
  const [payloadError, setPayloadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const base = state.status === "ready" ? state.data : null;

  useEffect(() => {
    if (!base) return;
    let alive = true;
    // Payload Beranda ikut cache-first: kunjungan kedua render angka
    // cache segera, refresh latar hanya bila lewat TTL lunak.
    const payloadKey = `home-payload:${base.user.userId}:${base.company.id}:${base.isOwner ? (base.isMobileView === false ? "desktop" : "mobile") : "kasir"}`;
    const cachedPayload = getBootstrapCache<typeof payload>(payloadKey);
    if (cachedPayload?.data) {
      setPayload(cachedPayload.data);
      if (isBootstrapCacheFresh(cachedPayload) && reloadKey === 0) return;
    }
    const savePayload = (value: NonNullable<typeof payload>) => {
      setBootstrapCache(payloadKey, value);
      if (alive) setPayload(value);
    };
    (async () => {
      try {
        if (!base.isOwner) {
          const res = await fetch("/api/pos/home", { cache: "no-store" });
          const data = await res.json().catch(() => ({}));
          if (!alive) return;
          if (!res.ok) {
            if (!cachedPayload?.data) setPayloadError(data.error || "Gagal memuat Beranda kasir.");
            else notifyBootstrapCache("Angka Beranda mungkin belum terbaru.", true);
            return;
          }
          const summary = data.summary ?? {};
          const otherTotal = Number(summary.otherTotal ?? 0);
          savePayload({
            kind: "kasir",
            data: {
              periodLabel: data.periodLabel ?? "Hari Ini",
              shift: data.shift
                ? {
                    id: "",
                    status: "OPEN",
                    cashierName: base.user.name,
                    cashAccountName: data.shift.cashAccountName ?? "",
                    openedAt: data.shift.openedAt,
                    openingCash: Number(data.shift.openingCash ?? 0),
                    cashSales: Number(data.shift.cashSales ?? 0),
                    otherCashMovement: Number(data.shift.otherCashMovement ?? 0),
                  }
                : null,
              totalBalance: Number(data.totalBalance ?? 0),
              cashBalance: Number(data.cashBalance ?? 0),
              qrisBalance: Number(data.qrisBalance ?? 0),
              otherNonCashBalance: otherTotal,
              summary: {
                transactionCount: Number(summary.transactionCount ?? 0),
                totalSales: Number(summary.totalSales ?? 0),
                averageTicket: Number(summary.averageTicket ?? 0),
                tunaiCount: Number(summary.tunaiCount ?? 0),
                tunaiTotal: Number(summary.tunaiTotal ?? 0),
                qrisCount: Number(summary.qrisCount ?? 0),
                qrisTotal: Number(summary.qrisTotal ?? 0),
                otherCount: Number(summary.otherCount ?? 0),
                otherTotal,
              },
              recentTransactions: (Array.isArray(data.recent) ? data.recent : []).map(
                (t: Record<string, unknown>) => ({
                  id: String(t.id ?? ""),
                  orderNo: String(t.transactionNo ?? ""),
                  channelId: String(t.channelId ?? "offline"),
                  paymentMethod: String(t.paymentMethod ?? ""),
                  grandTotal: Number(t.grandTotal ?? 0),
                  createdAt: String(t.transDate ?? ""),
                })
              ),
            },
          });
        } else if (base.isMobileView === false) {
          // Desktop: payload 9 field penuh persis SSR /home.
          const res = await fetch("/api/dashboard?view=desktop", { cache: "no-store" });
          const data = await res.json().catch(() => ({}));
          if (!alive) return;
          if (!res.ok) {
            if (!cachedPayload?.data) setPayloadError(data.error || "Gagal memuat dashboard.");
            else notifyBootstrapCache("Angka Beranda mungkin belum terbaru.", true);
            return;
          }
          savePayload({ kind: "owner", data: data as DashboardPayload });
        } else {
          const res = await fetch("/api/dashboard", { cache: "no-store" });
          const data = await res.json().catch(() => ({}));
          if (!alive) return;
          if (!res.ok) {
            if (!cachedPayload?.data) setPayloadError(data.error || "Gagal memuat dashboard.");
            else notifyBootstrapCache("Angka Beranda mungkin belum terbaru.", true);
            return;
          }
          const emptyAging = {
            openCount: 0,
            openTotal: 0,
            overdueCount: 0,
            overdueTotal: 0,
            buckets: [
              { label: "<1 months", value: 0 },
              { label: "1 months", value: 0 },
              { label: "2 months", value: 0 },
              { label: "3 months", value: 0 },
              { label: "Older", value: 0 },
            ],
          };
          savePayload({
            kind: "owner",
            data: {
              cashWidgets: data.cashWidgets ?? [],
              apAging: data.apAging ?? emptyAging,
              arAging: emptyAging,
              expenseBreakdown: data.expenseBreakdown ?? { slices: [], total: 0 },
              cashFlowMonthly: [],
              profitLossMonthly: data.profitLossMonthly ?? { netProfitYear: 0, series: [] },
              netAccountMovements: [],
              salesMonthly: { thisMonthCount: 0, thisMonthTotal: 0, series: [] },
              arApMonthly: { apCount: 0, apTotal: 0, arCount: 0, arTotal: 0, series: [] },
            },
          });
        }
      } catch {
        if (!alive) return;
        if (!cachedPayload?.data) setPayloadError("Gagal memuat Beranda. Periksa sinyal lalu coba lagi.");
        else notifyBootstrapCache("Angka Beranda mungkin belum terbaru. Periksa sinyal.", true);
      }
    })();
    return () => {
      alive = false;
    };
    // base berubah identitas tiap render bootstrap; kunci ulang hanya
    // saat user/company/isOwner/reload berubah.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base?.user.userId, base?.company.id, base?.isOwner, base?.isMobileView, reloadKey]);

  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  if (payloadError) {
    return (
      <ErrorScreen
        message={payloadError}
        onRetry={() => {
          setPayloadError("");
          setPayload(null);
          setReloadKey((k) => k + 1);
        }}
      />
    );
  }
  if (!base || !payload) return <LoadingScreen />;

  if (payload.kind === "kasir") {
    return (
      <CashierShell companyName={base.company.name} userName={base.user.name}>
        <CashierDashboardClient data={payload.data} userName={base.user.name} />
      </CashierShell>
    );
  }
  return (
    <AppShell
      companyName={base.company.name}
      userName={base.user.name}
      isDemo={base.company.isDemo}
      isOwner={base.isOwner}
    >
      <DashboardClient
        data={payload.data}
        companyName={base.company.name}
        userName={base.user.name}
        isMobileView={base.isMobileView !== false}
      />
    </AppShell>
  );
}

// ---------------------------------------------------------------------
// Tahap 3: Belanja (Pembelian + Biaya), Penjualan, Kehadiran,
// Riwayat Shift. Komponen layar sama persis halaman Worker; props
// dari bootstrap screen tahap 3. Detail/edit dibaca id-nya dari URL
// (/pembelian/[id], /pembelian/[id]/edit, dst) — shell statisnya
// disajikan _redirects Pages, URL tidak berubah.
// ---------------------------------------------------------------------


function usePathId() {
  const pathname = usePathname() || "";
  const segments = pathname.split("/").filter(Boolean);
  // /pembelian/[id] atau /pembelian/[id]/edit
  return segments[1] ? decodeURIComponent(segments[1]) : "";
}

function Shell({
  data,
  children,
}: {
  data: BootstrapBase;
  children: React.ReactNode;
}) {
  return (
    <AppShell
      companyName={data.company.name}
      userName={data.user.name}
      isDemo={data.company.isDemo}
      isOwner={data.isOwner}
    >
      {children}
    </AppShell>
  );
}

type PurchasesBootstrap = BootstrapBase &
  Pick<React.ComponentProps<typeof PurchasesClient>, "invoices">;

export function PembelianPagesClient() {
  const { state, retry } = useBootstrap<PurchasesBootstrap>("pembelian");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return (
    <Shell data={state.data}>
      <PurchasesClient invoices={state.data.invoices} />
    </Shell>
  );
}

type ExpensesBootstrap = BootstrapBase &
  Pick<React.ComponentProps<typeof ExpensesClient>, "expenses">;

export function BiayaPagesClient() {
  const { state, retry } = useBootstrap<ExpensesBootstrap>("biaya");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return (
    <Shell data={state.data}>
      <ExpensesClient expenses={state.data.expenses} />
    </Shell>
  );
}

type OverviewBootstrap = BootstrapBase & { overview: OverviewData };

export function PembelianOverviewPagesClient() {
  const { state, retry } = useBootstrap<OverviewBootstrap>("pembelian-overview");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return (
    <Shell data={state.data}>
      <OverviewClient data={state.data.overview} />
    </Shell>
  );
}

export function PenjualanOverviewPagesClient() {
  const { state, retry } = useBootstrap<OverviewBootstrap>("penjualan-overview");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return (
    <Shell data={state.data}>
      <OverviewClient data={state.data.overview} />
    </Shell>
  );
}

type SalesBootstrap = BootstrapBase &
  Pick<React.ComponentProps<typeof SalesClient>, "invoices" | "initialSalesGroups">;

export function PenjualanPagesClient() {
  const { state, retry } = useBootstrap<SalesBootstrap>("penjualan");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return (
    <Shell data={state.data}>
      <SalesClient invoices={state.data.invoices} initialSalesGroups={state.data.initialSalesGroups} />
    </Shell>
  );
}

type WorkforceBootstrap = BootstrapBase &
  Pick<React.ComponentProps<typeof WorkforceModuleClient>, "shifts">;

export function KehadiranPagesClient() {
  const { state, retry } = useBootstrap<WorkforceBootstrap>("kehadiran");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return (
    <Shell data={state.data}>
      <WorkforceModuleClient module="attendance" shifts={state.data.shifts} />
    </Shell>
  );
}

export function RiwayatShiftPagesClient() {
  const { state, retry } = useBootstrap<WorkforceBootstrap>("riwayat-shift");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return (
    <Shell data={state.data}>
      <WorkforceModuleClient module="shifts" shifts={state.data.shifts} />
    </Shell>
  );
}

type BillFormBootstrap = BootstrapBase &
  Omit<React.ComponentProps<typeof BillFormClient>, "isOwner" | "onCancel">;

export function PembelianBuatPagesClient() {
  const { state, retry } = useBootstrap<BillFormBootstrap>("pembelian-buat");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  const { screen: _screen, user: _user, company: _company, permissions: _permissions, ...props } = state.data;
  return (
    <Shell data={state.data}>
      <BillFormClient
        key={`create-${props.initialNo}`}
        {...props}
        isOwner={state.data.isOwner}
      />
    </Shell>
  );
}

export function PembelianEditPagesClient() {
  const id = usePathId();
  const { state, retry } = useBootstrap<BillFormBootstrap>("pembelian-edit", id);
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  const { screen: _screen, user: _user, company: _company, permissions: _permissions, ...props } = state.data;
  return (
    <Shell data={state.data}>
      <BillFormClient {...props} isOwner={state.data.isOwner} />
    </Shell>
  );
}

type BillDetailBootstrap = BootstrapBase &
  Omit<React.ComponentProps<typeof BillDetailClient>, "company" | "isOwner">;

function PembelianDetailInner() {
  const id = usePathId();
  const { state, retry } = useBootstrap<BillDetailBootstrap>("pembelian-detail", id);
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  const data = state.data;
  return (
    <Shell data={data}>
      <BillDetailClient
        company={{
          name: data.company.name,
          address: data.company.address,
          phone: data.company.phone,
          email: data.company.email,
        }}
        bill={data.bill}
        payments={data.payments}
        cashAccounts={data.cashAccounts}
        initialDate={data.initialDate}
        isOwner={data.isOwner}
        shiftCashAccount={data.shiftCashAccount}
        nextPaymentNo={data.nextPaymentNo}
        deductionAccounts={data.deductionAccounts}
        paymentTags={data.paymentTags}
      />
    </Shell>
  );
}

type ExpenseFormBootstrap = BootstrapBase &
  Omit<React.ComponentProps<typeof ExpenseFormClient>, "isOwner" | "onCancel">;

export function BiayaBuatPagesClient() {
  const { state, retry } = useBootstrap<ExpenseFormBootstrap>("biaya-buat");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  const { screen: _screen, user: _user, company: _company, permissions: _permissions, ...props } = state.data;
  return (
    <Shell data={state.data}>
      <ExpenseFormClient {...props} isOwner={state.data.isOwner} />
    </Shell>
  );
}

export function BiayaEditPagesClient() {
  const id = usePathId();
  const { state, retry } = useBootstrap<ExpenseFormBootstrap>("biaya-edit", id);
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  const { screen: _screen, user: _user, company: _company, permissions: _permissions, ...props } = state.data;
  return (
    <Shell data={state.data}>
      <ExpenseFormClient {...props} isOwner={state.data.isOwner} />
    </Shell>
  );
}

type ExpenseDetailBootstrap = BootstrapBase &
  Omit<React.ComponentProps<typeof ExpenseDetailClient>, "isOwner">;

function BiayaDetailInner() {
  const id = usePathId();
  const { state, retry } = useBootstrap<ExpenseDetailBootstrap>("biaya-detail", id);
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  const data = state.data;
  return (
    <Shell data={data}>
      <ExpenseDetailClient
        expense={data.expense}
        payments={data.payments}
        cashAccounts={data.cashAccounts}
        initialDate={data.initialDate}
        isOwner={data.isOwner}
        shiftCashAccount={data.shiftCashAccount}
      />
    </Shell>
  );
}

type InvoiceFormBootstrap = BootstrapBase &
  Omit<React.ComponentProps<typeof InvoiceFormClient>, "onCancel">;

export function PenjualanBuatPagesClient() {
  const { state, retry } = useBootstrap<InvoiceFormBootstrap>("penjualan-buat");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  const { screen: _screen, user: _user, company: _company, permissions: _permissions, isOwner: _isOwner, ...props } =
    state.data;
  return (
    <Shell data={state.data}>
      <InvoiceFormClient key={`create-${props.initialNo}`} {...props} />
    </Shell>
  );
}

export function PenjualanEditPagesClient() {
  const id = usePathId();
  const { state, retry } = useBootstrap<InvoiceFormBootstrap>("penjualan-edit", id);
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  const { screen: _screen, user: _user, company: _company, permissions: _permissions, isOwner: _isOwner, ...props } =
    state.data;
  // Halaman Worker penjualan/[id]/edit tidak meneruskan isOwner ke
  // AppShell; ditiru persis di sini.
  return (
    <AppShell
      companyName={state.data.company.name}
      userName={state.data.user.name}
      isDemo={state.data.company.isDemo}
    >
      <InvoiceFormClient {...props} />
    </AppShell>
  );
}

type InvoiceDetailBootstrap = BootstrapBase &
  Omit<React.ComponentProps<typeof InvoiceDetailClient>, "company">;

function PenjualanDetailInner() {
  const id = usePathId();
  const { state, retry } = useBootstrap<InvoiceDetailBootstrap>("penjualan-detail", id);
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  const data = state.data;
  return (
    <Shell data={data}>
      <InvoiceDetailClient
        company={{
          name: data.company.name,
          address: data.company.address,
          phone: data.company.phone,
          email: data.company.email,
        }}
        invoice={data.invoice}
        payments={data.payments}
        cashAccounts={data.cashAccounts}
        initialDate={data.initialDate}
        nextPaymentNo={data.nextPaymentNo}
        deductionAccounts={data.deductionAccounts}
        paymentTags={data.paymentTags}
      />
    </Shell>
  );
}

// ---------------------------------------------------------------------
// Tahap 4: laporan + sub-laporan, produk, pusat-harga, resep,
// pengaturan (+promo/pemetaan tanpa AppShell, persis Worker),
// karyawan, kontak, inventori, kas-bank (+detail shell), jurnal,
// konversi, perusahaan, akun, penggajian (stub, menu tetap
// tersembunyi). Komponen sama persis; props dari bootstrap tahap 4.
// ---------------------------------------------------------------------

function Stage4Shell<T extends BootstrapBase>({
  screen,
  id,
  children,
}: {
  screen: Screen;
  id?: string;
  children: (data: T) => React.ReactNode;
}) {
  const { state, retry } = useBootstrap<T>(screen, id);
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return <Shell data={state.data}>{children(state.data)}</Shell>;
}

type LaporanBootstrap = BootstrapBase & React.ComponentProps<typeof ReportsClient>;

export function LaporanPagesClient() {
  return (
    <Stage4Shell<LaporanBootstrap> screen="laporan">
      {(data) => (
        <ReportsClient
          trialRows={data.trialRows}
          sumTrialDebit={data.sumTrialDebit}
          sumTrialCredit={data.sumTrialCredit}
          ledgers={data.ledgers}
        />
      )}
    </Stage4Shell>
  );
}

export function LaporanPembelianPerItemPagesClient() {
  return (
    <Stage4Shell screen="laporan-pembelian-per-item">
      {() => <PembelianPerItemClient />}
    </Stage4Shell>
  );
}

export function LaporanPembelianPerVendorPagesClient() {
  return (
    <Stage4Shell screen="laporan-pembelian-per-vendor">
      {() => <PembelianPerVendorClient />}
    </Stage4Shell>
  );
}

export function LaporanPenjualanPerItemPagesClient() {
  return (
    <Stage4Shell screen="laporan-penjualan-per-item">
      {() => <PenjualanPerItemClient />}
    </Stage4Shell>
  );
}

export function LaporanPenjualanPerPelangganPagesClient() {
  return (
    <Stage4Shell screen="laporan-penjualan-per-pelanggan">
      {() => <PenjualanPerPelangganClient />}
    </Stage4Shell>
  );
}

type ProdukBootstrap = BootstrapBase & React.ComponentProps<typeof ProductsClient>;

export function ProdukPagesClient() {
  return (
    <Stage4Shell<ProdukBootstrap> screen="produk">
      {(data) => (
        <ProductsClient
          initialProducts={data.initialProducts}
          initialCategories={data.initialCategories}
          accounts={data.accounts}
          initialUnitConversions={data.initialUnitConversions}
          initialRecipes={data.initialRecipes}
          initialUpPrices={data.initialUpPrices}
        />
      )}
    </Stage4Shell>
  );
}

type PusatHargaBootstrap = BootstrapBase & React.ComponentProps<typeof PusatHargaClient>;

export function PusatHargaPagesClient() {
  return (
    <Stage4Shell<PusatHargaBootstrap> screen="pusat-harga">
      {(data) => (
        <PusatHargaClient
          initialProducts={data.initialProducts}
          initialRecipes={data.initialRecipes}
          initialUnitConversions={data.initialUnitConversions}
          initialUpPrices={data.initialUpPrices}
          initialProductChannelVisibility={data.initialProductChannelVisibility}
          initialStrikePromos={data.initialStrikePromos}
          stockAvgCosts={data.stockAvgCosts}
          latestPurchaseCosts={data.latestPurchaseCosts}
        />
      )}
    </Stage4Shell>
  );
}

type ResepBootstrap = BootstrapBase & React.ComponentProps<typeof ResepClient>;

export function ResepPagesClient() {
  return (
    <Stage4Shell<ResepBootstrap> screen="resep">
      {(data) => (
        <ResepClient
          initialProducts={data.initialProducts}
          initialRecipes={data.initialRecipes}
          initialUnitConversions={data.initialUnitConversions}
          stockAvgCosts={data.stockAvgCosts}
          latestPurchaseCosts={data.latestPurchaseCosts}
        />
      )}
    </Stage4Shell>
  );
}

type KonversiBootstrap = BootstrapBase & React.ComponentProps<typeof KonversiClient>;

export function KonversiPagesClient() {
  return (
    <Stage4Shell<KonversiBootstrap> screen="konversi">
      {(data) => (
        <KonversiClient
          initialProducts={data.initialProducts}
          initialUnitConversions={data.initialUnitConversions}
          stockAvgCosts={data.stockAvgCosts}
          latestPurchaseCosts={data.latestPurchaseCosts}
        />
      )}
    </Stage4Shell>
  );
}

interface PengaturanBootstrap extends BootstrapBase {
  settingsUser: React.ComponentProps<typeof SettingsClient>["user"];
  settingsCompany: React.ComponentProps<typeof SettingsClient>["company"];
}

export function PengaturanPagesClient() {
  const { state, retry } = useBootstrap<PengaturanBootstrap>("pengaturan");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  const data = state.data;
  // AppShell userName dari tabel User (settingsUser), persis Worker.
  return (
    <AppShell
      companyName={data.company.name}
      userName={data.settingsUser.name}
      isDemo={data.company.isDemo}
    >
      <SettingsClient isOwner={data.isOwner} user={data.settingsUser} company={data.settingsCompany} />
    </AppShell>
  );
}

type PromoBootstrap = BootstrapBase & React.ComponentProps<typeof ChannelSettingsClient>;

// Tanpa AppShell, persis halaman Worker pengaturan/promo.
export function PengaturanPromoPagesClient() {
  const { state, retry } = useBootstrap<PromoBootstrap>("pengaturan-promo");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return (
    <ChannelSettingsClient initialSettings={state.data.initialSettings} products={state.data.products} />
  );
}

type PemetaanBootstrap = BootstrapBase & React.ComponentProps<typeof PaymentMappingClient>;

// Tanpa AppShell, persis halaman Worker; menu tetap tersembunyi.
export function PengaturanPemetaanPagesClient() {
  const { state, retry } = useBootstrap<PemetaanBootstrap>("pengaturan-pemetaan-pembayaran");
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return (
    <PaymentMappingClient accounts={state.data.accounts} initialMappings={state.data.initialMappings} />
  );
}

type KaryawanBootstrap = BootstrapBase & React.ComponentProps<typeof EmployeesClient>;

export function PengaturanKaryawanPagesClient() {
  return (
    <Stage4Shell<KaryawanBootstrap> screen="pengaturan-karyawan">
      {(data) => <EmployeesClient initialEmployees={data.initialEmployees} />}
    </Stage4Shell>
  );
}

type KontakBootstrap = BootstrapBase & React.ComponentProps<typeof ContactsClient>;

export function KontakPagesClient() {
  return (
    <Stage4Shell<KontakBootstrap> screen="kontak">
      {(data) => <ContactsClient initialContacts={data.initialContacts} />}
    </Stage4Shell>
  );
}

type InventoriBootstrap = BootstrapBase & React.ComponentProps<typeof InventoryClient>;

export function InventoriPagesClient() {
  return (
    <Stage4Shell<InventoriBootstrap> screen="inventori">
      {(data) => (
        <InventoryClient
          initialStocks={data.initialStocks}
          initialMovements={data.initialMovements}
          initialWarehouses={data.initialWarehouses}
          products={data.products}
          initialDate={data.initialDate}
          unitConversions={data.unitConversions}
          initialMinStocks={data.initialMinStocks}
        />
      )}
    </Stage4Shell>
  );
}

type KasBankBootstrap = BootstrapBase & React.ComponentProps<typeof CashBankClient>;

export function KasBankPagesClient() {
  return (
    <Stage4Shell<KasBankBootstrap> screen="kas-bank">
      {(data) => (
        <CashBankClient
          cashAccounts={data.cashAccounts}
          allAccounts={data.allAccounts}
          initialDate={data.initialDate}
          isOwner={data.isOwner}
        />
      )}
    </Stage4Shell>
  );
}

type KasBankDetailBootstrap = BootstrapBase &
  React.ComponentProps<typeof CashAccountDetailClient>;

function KasBankDetailInner() {
  const id = usePathId();
  return (
    <Stage4Shell<KasBankDetailBootstrap> screen="kas-bank-detail" id={id}>
      {(data) => (
        <CashAccountDetailClient
          account={data.account}
          cashAccounts={data.cashAccounts}
          allAccounts={data.allAccounts}
          summary={data.summary}
          initialDate={data.initialDate}
        />
      )}
    </Stage4Shell>
  );
}

type JurnalBootstrap = BootstrapBase & React.ComponentProps<typeof JournalsClient>;

export function JurnalPagesClient() {
  return (
    <Stage4Shell<JurnalBootstrap> screen="jurnal">
      {(data) => (
        <JournalsClient
          initialJournals={data.initialJournals}
          accounts={data.accounts}
          contacts={data.contacts}
        />
      )}
    </Stage4Shell>
  );
}

type PerusahaanBootstrap = BootstrapBase & React.ComponentProps<typeof CompaniesClient>;

export function PerusahaanPagesClient() {
  return (
    <Stage4Shell<PerusahaanBootstrap> screen="perusahaan">
      {(data) => (
        <CompaniesClient initialCompanies={data.initialCompanies} initialActiveId={data.initialActiveId} />
      )}
    </Stage4Shell>
  );
}

type AkunBootstrap = BootstrapBase & React.ComponentProps<typeof AccountsClient>;

export function AkunPagesClient() {
  return (
    <Stage4Shell<AkunBootstrap> screen="akun">
      {(data) => <AccountsClient initialAccounts={data.initialAccounts} />}
    </Stage4Shell>
  );
}

export function PenggajianPagesClient() {
  return (
    <Stage4Shell screen="penggajian">
      {() => <WorkforceModuleClient module="payroll" />}
    </Stage4Shell>
  );
}

// ---------------------------------------------------------------------
// Penjaga shell detail: _redirects Pages menyajikan shell detail
// juga untuk segmen statis 'buat' (dan wildcard lama menangkap
// daftar /penjualan/ dengan splat kosong) — terbukti live
// 2026-12-23 daftar Tagihan Penjualan tampil 'Data tidak
// ditemukan.' karena bootstrap detail dipanggil tanpa id.
// Wrapper ini memilih layar yang benar dari URL sebelum bootstrap
// apa pun ditembak: id kosong -> daftar, id 'buat' -> form buat,
// selain itu detail asli. Aturan _redirects sekarang placeholder
// :id, penjaga ini lapis kedua bila aturan berubah lagi.
// ---------------------------------------------------------------------

export function PembelianDetailPagesClient() {
  const id = usePathId();
  if (!id) return <PembelianPagesClient />;
  if (id === "buat") return <PembelianBuatPagesClient />;
  if (id === "overview") return <PembelianOverviewPagesClient />;
  if (id === "pesanan") return <PesananPembelianPagesClient />;
  if (id === "pengiriman") return <PengirimanPembelianPagesClient />;
  return <PembelianDetailInner />;
}

export function BiayaDetailPagesClient() {
  const id = usePathId();
  if (!id) return <BiayaPagesClient />;
  if (id === "buat") return <BiayaBuatPagesClient />;
  return <BiayaDetailInner />;
}

export function PenjualanDetailPagesClient() {
  const id = usePathId();
  if (!id) return <PenjualanPagesClient />;
  if (id === "buat") return <PenjualanBuatPagesClient />;
  if (id === "overview") return <PenjualanOverviewPagesClient />;
  if (id === "penawaran") return <PenawaranPagesClient />;
  if (id === "pemesanan") return <PemesananPagesClient />;
  if (id === "pengiriman") return <PengirimanPagesClient />;
  return <PenjualanDetailInner />;
}

export function KasBankDetailPagesClient() {
  const id = usePathId();
  if (!id) return <KasBankPagesClient />;
  return <KasBankDetailInner />;
}

// ---------------------------------------------------------------------
// Dokumen alur: Penawaran/Pemesanan/Pengiriman (Penjualan) +
// Pesanan/Pengiriman Pembelian. Screen bootstrap dokumen-<kind>
// [-buat|-detail|-edit]; id detail/edit segmen ketiga URL
// (/penjualan/penawaran/[id]). Penjaga shell sama pola Tagihan:
// id kosong -> daftar, id 'buat' -> form buat.
// ---------------------------------------------------------------------

type FlowListBootstrap = BootstrapBase & { docs: FlowDoc[] };
type FlowFormBootstrap = BootstrapBase & {
  options: FlowFormOptions;
  initialTransDate: string;
  doc?: FlowDocDetail;
};
type FlowDetailBootstrap = BootstrapBase & { doc: FlowDocDetail };

function useFlowPathId() {
  const pathname = usePathname() || "";
  const segments = pathname.split("/").filter(Boolean);
  return segments[2] ? decodeURIComponent(segments[2]) : "";
}

function FlowListPagesClient({ kind }: { kind: FlowKind }) {
  const { state, retry } = useBootstrap<FlowListBootstrap>(`dokumen-${kind}` as Screen);
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return (
    <Shell data={state.data}>
      <DocumentFlowClient kind={kind} docs={state.data.docs} />
    </Shell>
  );
}

function FlowBuatPagesClient({ kind }: { kind: FlowKind }) {
  const { state, retry } = useBootstrap<FlowFormBootstrap>(`dokumen-${kind}-buat` as Screen);
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return (
    <Shell data={state.data}>
      <DocumentFlowFormClient
        key={`create-${state.data.options.initialNo}`}
        kind={kind}
        mode="create"
        options={state.data.options}
        initialTransDate={state.data.initialTransDate}
      />
    </Shell>
  );
}

function FlowEditPagesClient({ kind }: { kind: FlowKind }) {
  const id = useFlowPathId();
  const { state, retry } = useBootstrap<FlowFormBootstrap>(`dokumen-${kind}-edit` as Screen, id);
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return (
    <Shell data={state.data}>
      <DocumentFlowFormClient
        kind={kind}
        mode="edit"
        doc={state.data.doc}
        options={state.data.options}
        initialTransDate={state.data.initialTransDate}
      />
    </Shell>
  );
}

function FlowDetailInner({ kind }: { kind: FlowKind }) {
  const id = useFlowPathId();
  const { state, retry } = useBootstrap<FlowDetailBootstrap>(`dokumen-${kind}-detail` as Screen, id);
  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={retry} />;
  return (
    <Shell data={state.data}>
      <DocumentFlowDetailClient kind={kind} doc={state.data.doc} companyName={state.data.company.name} />
    </Shell>
  );
}

function FlowDetailPagesClient({ kind }: { kind: FlowKind }) {
  const id = useFlowPathId();
  if (!id) return <FlowListPagesClient kind={kind} />;
  if (id === "buat") return <FlowBuatPagesClient kind={kind} />;
  return <FlowDetailInner kind={kind} />;
}

export function PenawaranPagesClient() { return <FlowListPagesClient kind="penawaran" />; }
export function PenawaranBuatPagesClient() { return <FlowBuatPagesClient kind="penawaran" />; }
export function PenawaranDetailPagesClient() { return <FlowDetailPagesClient kind="penawaran" />; }
export function PenawaranEditPagesClient() { return <FlowEditPagesClient kind="penawaran" />; }
export function PemesananPagesClient() { return <FlowListPagesClient kind="pemesanan" />; }
export function PemesananBuatPagesClient() { return <FlowBuatPagesClient kind="pemesanan" />; }
export function PemesananDetailPagesClient() { return <FlowDetailPagesClient kind="pemesanan" />; }
export function PemesananEditPagesClient() { return <FlowEditPagesClient kind="pemesanan" />; }
export function PengirimanPagesClient() { return <FlowListPagesClient kind="pengiriman" />; }
export function PengirimanBuatPagesClient() { return <FlowBuatPagesClient kind="pengiriman" />; }
export function PengirimanDetailPagesClient() { return <FlowDetailPagesClient kind="pengiriman" />; }
export function PengirimanEditPagesClient() { return <FlowEditPagesClient kind="pengiriman" />; }
export function PesananPembelianPagesClient() { return <FlowListPagesClient kind="pesanan-pembelian" />; }
export function PesananPembelianBuatPagesClient() { return <FlowBuatPagesClient kind="pesanan-pembelian" />; }
export function PesananPembelianDetailPagesClient() { return <FlowDetailPagesClient kind="pesanan-pembelian" />; }
export function PesananPembelianEditPagesClient() { return <FlowEditPagesClient kind="pesanan-pembelian" />; }
export function PengirimanPembelianPagesClient() { return <FlowListPagesClient kind="pengiriman-pembelian" />; }
export function PengirimanPembelianBuatPagesClient() { return <FlowBuatPagesClient kind="pengiriman-pembelian" />; }
export function PengirimanPembelianDetailPagesClient() { return <FlowDetailPagesClient kind="pengiriman-pembelian" />; }
export function PengirimanPembelianEditPagesClient() { return <FlowEditPagesClient kind="pengiriman-pembelian" />; }
