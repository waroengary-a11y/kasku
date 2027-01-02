"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import { hasPagePermission, type PagePermission } from "@/lib/permissions";
import { useEmployeeNavigation } from "@/components/EmployeeNavigationProvider";
import { SelfOrderNavBadge } from "@/components/SelfOrderPanel";
import {
  ArrowLeft,
  Menu,
  Search,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Bell,
  LogOut,
  Trash2,
  Sun,
  PanelLeft,
  X,
  Home,
  ShoppingBag,
  ShoppingCart,
  Wallet,
  Package,
  Boxes,
  BarChart3,
  CreditCard,
  BookOpen,
  Building2,
  Users,
  UserCheck,
  Banknote,
  History,
  Settings,
  Tag,
  ChefHat,
  ArrowRightLeft,
} from "lucide-react";
import {
  IconBeranda,
  IconPenjualan,
  IconPembelian,
  IconBiaya,
  IconProduk,
  IconInventori,
  IconLaporan,
  IconKasBank,
  IconAkun,
  IconJurnal,
  IconKontak,
  IconPengaturan,
  IconSubOverview,
  IconSubTagihan,
  IconPromo,
  IconKasir,
} from "@/components/KledoIcons";

interface AppShellProps {
  companyName: string;
  userName: string;
  isDemo: boolean;
  isOwner?: boolean;
  children: React.ReactNode;
}

const navItems = [
  { href: "/kasir", label: "Kasir POS", Icon: IconKasir, permission: "pos" },
  { href: "/pesanan-masuk", label: "Pesanan Masuk", Icon: ShoppingBag, permission: "pos" },
  { href: "/kehadiran", label: "Kehadiran", Icon: UserCheck, permission: "attendance" },
  { href: "/penggajian", label: "Penggajian", Icon: Banknote, permission: "payroll" },
  { href: "/riwayat-shift", label: "Riwayat Shift", Icon: History, permission: "shifts" },
  { href: "/biaya", label: "Biaya", Icon: IconBiaya, permission: "expenses" },
  { href: "/produk", label: "Produk & Resep", Icon: IconProduk, permission: "products" },
  { href: "/inventori", label: "Inventori", Icon: IconInventori, permission: "inventory" },
  { href: "/resep", label: "Resep Menu", Icon: IconProduk, permission: "recipes" },
  { href: "/pusat-harga", label: "Harga & Promo", Icon: Tag, permission: "products" },
  { href: "/konversi", label: "Konversi Satuan", Icon: IconInventori, permission: "conversions" },
  { href: "/pengaturan/promo", label: "Harga & Promo", Icon: IconPromo, permission: "channelSettings" },
  { href: "/laporan", label: "Laporan", Icon: IconLaporan, permission: "reports" },
  { href: "/kas-bank", label: "Kas & Bank", Icon: IconKasBank, permission: "cashBank" },
  { href: "/akun", label: "Akun", Icon: IconAkun, permission: "accounts" },
  { href: "/jurnal", label: "Jurnal Umum", Icon: IconJurnal, permission: "journals" },
];

const salesItems = [
  { label: "Overview", Icon: IconSubOverview, href: "/penjualan/overview" },
  { label: "Tagihan", Icon: IconSubTagihan, href: "/penjualan" },
];

const purchaseItems = [
  { label: "Overview", Icon: IconSubOverview, href: "/pembelian/overview" },
  { label: "Tagihan Pembelian", Icon: IconSubTagihan, href: "/pembelian" },
];

// Menu disembunyikan dari navigasi (keputusan hemat D1 / fokus resto
// ayam geprek, 2026-12-19): fitur, data, dan route TIDAK dihapus —
// halaman tetap bisa dibuka langsung via URL-nya. Untuk memunculkan
// lagi, hapus href/label dari daftar ini (samakan dengan daftar di
// EmployeeBottomNav.tsx).
// - /penggajian: halaman stub, belum ada perhitungan gaji sama sekali.
// - /akun & /jurnal: akuntansi manual; jurnal terisi otomatis dari
//   POS/pembelian/biaya, dibuka hanya saat audit.
// - /konversi & /pengaturan/pemetaan-pembayaran: pengaturan sekali
//   jalan; data yang sudah diatur tetap dipakai resep/POS.
// - Penjualan/Pembelian hanya Overview + Tagihan (keputusan user
//   2026-12-25): tidak ada submenu dokumen sampingan.
const HIDDEN_NAV_HREFS = new Set([
  "/penggajian",
  "/akun",
  "/jurnal",
  "/konversi",
  "/pengaturan/pemetaan-pembayaran",
]);
const HIDDEN_SUBMENU_LABELS = new Set<string>([]);
const visibleSalesItems = salesItems.filter((item) => !HIDDEN_SUBMENU_LABELS.has(item.label));
const visiblePurchaseItems = purchaseItems.filter((item) => !HIDDEN_SUBMENU_LABELS.has(item.label));

// Breadcrumb per rute. Pathname WAJIB sudah dinormalisasi tanpa
// trailing slash (Pages menyajikan daftar sebagai /pembelian/):
// tanpa itu daftar jatuh ke label "Detail" (bug 2026-12-25).
// "Detail" hanya untuk detail asli; buat/edit labelnya sendiri.
type BreadcrumbItem = { label: string; href?: string };

export function getBreadcrumbTrail(pathname: string): BreadcrumbItem[] {
  const segments = pathname.split("/").filter(Boolean);
  const [section, id, action] = segments;

  if (section === "penjualan" || section === "pembelian") {
    const moduleLabel = section === "penjualan" ? "Penjualan" : "Pembelian";
    const listLabel = section === "penjualan" ? "Tagihan" : "Tagihan Pembelian";
    const trail: BreadcrumbItem[] = [{ label: moduleLabel, href: `/${section}` }];
    if (!id) trail.push({ label: listLabel });
    else if (id === "overview") trail.push({ label: "Overview" });
    else if (id === "buat") trail.push({ label: `Tambah ${listLabel}` });
    else if (action === "edit") trail.push({ label: "Detail", href: `/${section}/${id}` }, { label: "Edit" });
    else trail.push({ label: "Detail" });
    return trail;
  }
  if (section === "biaya") {
    if (!id) return [{ label: "Biaya" }];
    const trail: BreadcrumbItem[] = [{ label: "Biaya", href: "/biaya" }];
    if (id === "buat") trail.push({ label: "Catat Biaya Baru" });
    else if (action === "edit") trail.push({ label: "Detail", href: `/biaya/${id}` }, { label: "Edit" });
    else trail.push({ label: "Detail" });
    return trail;
  }
  if (section === "kas-bank") {
    if (!id) return [{ label: "Kas & Bank" }];
    return [{ label: "Kas & Bank", href: "/kas-bank" }, { label: "Detail" }];
  }
  if (section === "laporan" && id) {
    const subLabels: Record<string, string> = {
      "pembelian-per-item": "Pembelian per Produk",
      "pembelian-per-vendor": "Pembelian per Vendor",
      "penjualan-per-item": "Penjualan per Produk",
      "penjualan-per-pelanggan": "Pendapatan per Pelanggan",
    };
    return [{ label: "Laporan", href: "/laporan" }, { label: subLabels[id] ?? "Detail" }];
  }
  if (pathname === "/home") return [{ label: "Ringkasan" }];
  if (pathname.startsWith("/pesanan-masuk")) return [{ label: "Pesanan Masuk" }];
  if (pathname.startsWith("/kehadiran")) return [{ label: "Kehadiran" }];
  if (pathname.startsWith("/penggajian")) return [{ label: "Penggajian" }];
  if (pathname.startsWith("/riwayat-shift")) return [{ label: "Riwayat Shift" }];
  if (pathname === "/produk/variasi") return [{ label: "Produk & Resep" }, { label: "Variasi" }];
  if (pathname === "/produk") return [{ label: "Produk & Resep" }];
  if (pathname.startsWith("/inventori")) return [{ label: "Inventori" }];
  if (pathname.startsWith("/resep")) return [{ label: "Resep Menu" }];
  if (pathname.startsWith("/pusat-harga")) return [{ label: "Pusat Harga" }];
  if (pathname.startsWith("/konversi")) return [{ label: "Konversi Satuan" }];
  if (pathname.startsWith("/akun")) return [{ label: "Akun / COA" }];
  if (pathname.startsWith("/jurnal")) return [{ label: "Jurnal Umum" }];
  if (pathname.startsWith("/kontak")) return [{ label: "Kontak" }];
  if (pathname.startsWith("/laporan")) return [{ label: "Laporan" }];
  if (pathname.startsWith("/pengaturan/promo")) return [{ label: "Harga & Promo" }];
  if (pathname.startsWith("/pengaturan/pemetaan-pembayaran")) return [{ label: "Pemetaan Pembayaran POS" }];
  if (pathname.startsWith("/pengaturan")) return [{ label: "Pengaturan" }];
  return [{ label: "KASKU" }];
}

function getDesktopBackHref(pathname: string) {
  const segments = pathname.split("/").filter(Boolean);
  const [section, id, action] = segments;
  if (section && ["penjualan", "pembelian", "biaya"].includes(section)) {
    if (id === "buat") return `/${section}`;
    if (id && action === "edit") return `/${section}/${id}`;
    if (id) return `/${section}`;
  }
  if (section === "kas-bank" && id) return "/kas-bank";
  if (section === "laporan" && id) return "/laporan";
  if (pathname === "/pengaturan/promo") return "/pengaturan";
  if (pathname === "/perusahaan") return "/";
  return null;
}

export function AppShell({ companyName, userName, isDemo, isOwner: isOwnerProp, children }: AppShellProps) {
  const rawPathname = usePathname() || "/";
  // Pages menyajikan rute direktori dengan trailing slash
  // (/pembelian/); Worker tanpa. Normalisasi di sini supaya
  // breadcrumb + nav aktif sama di kedua host.
  const pathname = rawPathname.length > 1 ? rawPathname.replace(/\/+$/, "") : rawPathname;
  const router = useRouter();
  const { navigationSession, registerLogoutHandler } = useEmployeeNavigation();
  const desktopBackHref = getDesktopBackHref(pathname);
  const [clearingDemo, setClearingDemo] = useState(false);
  const [salesOpen, setSalesOpen] = useState(pathname.startsWith("/penjualan"));
  const [purchaseOpen, setPurchaseOpen] = useState(pathname.startsWith("/pembelian"));
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      if (localStorage.getItem("kasku_sidebar_collapsed") === "true") {
        setCollapsed(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("kasku_sidebar_collapsed", String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }
  const [menuQuery, setMenuQuery] = useState("");
  const [companyDropdownOpen, setCompanyDropdownOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const desktopAccountMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileAccountMenuRef = useRef<HTMLDivElement | null>(null);
  const [companies, setCompanies] = useState<Array<{ id: string; name: string }>>([]);
  const [currentCompanyId, setCurrentCompanyId] = useState("");
  const [showNewCompany, setShowNewCompany] = useState(false);
  const [newCompanyName, setNewCompanyName] = useState("");
  const [newCompanyDemo, setNewCompanyDemo] = useState(false);
  const isOwner = isOwnerProp ?? navigationSession?.isOwner ?? false;
  // Hamburger di hero Beranda owner (gaya APK) membuka drawer yang sama.
  useEffect(() => {
    const open = () => setMobileOpen(true);
    window.addEventListener("kasku-open-mobile-menu", open);
    return () => window.removeEventListener("kasku-open-mobile-menu", open);
  }, []);
  const pagePermissions = navigationSession?.permissions ?? null;

  function canAccess(permission: PagePermission) {
    return isOwner || (pagePermissions !== null && hasPagePermission(pagePermissions, permission));
  }

  async function toggleCompanyDropdown() {
    const next = !companyDropdownOpen;
    setCompanyDropdownOpen(next);
    if (next && companies.length === 0) {
      const res = await fetch("/api/companies");
      if (res.ok) {
        const d = await res.json();
        setCompanies(d.companies || []);
        setCurrentCompanyId(d.currentCompanyId || "");
      }
    }
  }

  async function switchCompany(companyId: string) {
    const res = await fetch("/api/companies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "switch", companyId }),
    });
    if (res.ok) {
      setCurrentCompanyId(companyId);
      setCompanyDropdownOpen(false);
      window.dispatchEvent(new Event("kasku:refresh-navigation-session"));
      router.refresh();
    }
  }

  async function createCompany(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/companies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create", name: newCompanyName, withDemo: newCompanyDemo }),
    });
    if (res.ok) {
      const d = await res.json();
      setCompanies((prev) => [...prev, d.company]);
      setCurrentCompanyId(d.company.id);
      setNewCompanyName("");
      setShowNewCompany(false);
      setCompanyDropdownOpen(false);
      window.dispatchEvent(new Event("kasku:refresh-navigation-session"));
      router.refresh();
    }
  }

  async function handleClearDemo() {
    if (!confirm("Hapus semua data demo (kontak & jurnal contoh) untuk mulai pembukuan bersih?")) {
      return;
    }
    setClearingDemo(true);
    try {
      const res = await fetch("/api/company/clear-demo", { method: "POST" });
      if (res.ok) router.refresh();
    } finally {
      setClearingDemo(false);
    }
  }

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const response = await fetch("/api/auth/session", { method: "POST" });
      if (response.status === 409) {
        try { sessionStorage.setItem("kasku_close_shift_before_logout", "1"); } catch { /* ignore storage errors */ }
        setAccountMenuOpen(false);
        router.push("/kasir");
        return;
      }
      if (!response.ok) return;
      setAccountMenuOpen(false);
      router.replace("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  useEffect(() => {
    setAccountMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      const inDesktop = desktopAccountMenuRef.current?.contains(target);
      const inMobile = mobileAccountMenuRef.current?.contains(target);
      if (!inDesktop && !inMobile) {
        setAccountMenuOpen(false);
      }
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

  const logoutHandlerRef = useRef(handleLogout);
  logoutHandlerRef.current = handleLogout;
  useEffect(
    () => registerLogoutHandler(() => logoutHandlerRef.current()),
    [registerLogoutHandler],
  );

  const q = menuQuery.trim().toLowerCase();
  // Hak akses tetap per halaman. Jika Produk tidak diizinkan, pertahankan
  // pintu masuk langsung ke bagian yang boleh diakses karyawan.
  const grouped = canAccess("products");
  const isCatalog = ["/produk", "/produk/variasi", "/resep", "/konversi"].includes(pathname);
  const isPricing = pathname === "/pusat-harga" || pathname === "/pengaturan/promo";
  const filteredNav = navItems.filter(item => {
    if (!canAccess(item.permission as PagePermission)) return false;
    if (grouped && ["/resep", "/konversi", "/pengaturan/promo"].includes(item.href)) return false;
    if (item.href !== "/konversi" && HIDDEN_NAV_HREFS.has(item.href)) return false;
    const aliases = item.href === "/produk" ? " bahan konversi variasi" : item.href === "/pusat-harga" ? " komisi diskon simulator" : "";
    return !q || (item.label.toLowerCase() + aliases).includes(q);
  });
  const catalogTabs = [
    { href: "/produk", label: "Produk & Bahan", show: grouped },
    { href: "/resep", label: "Resep Menu & HPP", show: canAccess("recipes") },
    { href: "/produk/variasi", label: "Variasi", show: canAccess("channelSettings") },
    { href: "/konversi", label: "Konversi Satuan", show: canAccess("conversions") && (!grouped || pathname === "/konversi") },
  ];
  const priceTabs = [
    { href: "/pusat-harga", label: "Pusat Harga", show: grouped },
    { href: "/pengaturan/promo#promo", label: "Diskon & Promo", show: canAccess("channelSettings") },
    { href: "/pengaturan/promo#channels", label: "Komisi Platform", show: canAccess("channelSettings") },
    { href: "/pengaturan/promo#simulator", label: "Simulator", show: canAccess("channelSettings") },
  ];
  const sectionTabs = (isCatalog ? catalogTabs : pathname === "/pusat-harga" ? priceTabs : []).filter(t => t.show);
  const showSales = canAccess("sales") && (!q || "penjualan".includes(q) || visibleSalesItems.some((s) => s.label.toLowerCase().includes(q)));
  const showPurchases = canAccess("purchases") && (!q || "pembelian".includes(q) || visiblePurchaseItems.some((s) => s.label.toLowerCase().includes(q)));

  return (
    <div className="kledo-app-shell">
      {/* Mobile Drawer (Matches Kledo Mobile App) */}
      {isOwner && (
      <div
        className={`fixed inset-0 z-50 lg:hidden transition-all duration-300 ${
          mobileOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      >
        {/* Dark Backdrop */}
        <div
          className="absolute inset-0 bg-slate-950/60 transition-opacity"
          onClick={() => setMobileOpen(false)}
        />

        {/* Blue Sidebar Drawer */}
        <aside
          className={`absolute inset-y-0 left-0 w-[285px] max-w-[85vw] bg-gradient-to-b from-[#1e40af] via-[#1d4ed8] to-[#1e3a8a] text-white shadow-2xl flex flex-col justify-between overflow-y-auto transform transition-transform duration-300 ease-out z-10 ${
            mobileOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <div className="p-5">
            {/* Brand Row with Stylized Logo and Close Button */}
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-1.5 text-2xl font-black tracking-tight text-white select-none">
                <span>kas</span>
                <div className="flex flex-col gap-1 justify-center py-0.5">
                  <span className="w-5 h-1 bg-white rounded-full opacity-90" />
                  <span className="w-4 h-1 bg-white rounded-full opacity-90" />
                  <span className="w-5 h-1 bg-white rounded-full" />
                </div>
                <span>ku</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10"
                aria-label="Tutup menu"
              >
                <X size={20} />
              </button>
            </div>

            {/* User Name */}
            <div className="text-xl font-extrabold tracking-wide text-white mb-2 uppercase">
              {userName}
            </div>

            {/* Company Switcher Pill */}
            <div className="relative mb-5">
              <button
                type="button"
                onClick={toggleCompanyDropdown}
                className="w-full bg-white text-blue-700 font-semibold px-4 py-2.5 rounded-full flex items-center justify-between text-xs shadow-md active:scale-98 transition"
              >
                <span className="truncate pr-2">{companyName}</span>
                <ChevronDown size={15} className="text-blue-700 flex-shrink-0" />
              </button>

              {/* Company Switcher Dropdown */}
              {companyDropdownOpen && (
                <div className="absolute left-0 right-0 top-full mt-2 bg-white rounded-2xl shadow-xl py-2 z-50 text-slate-800 text-xs">
                  <div className="px-3 py-1 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    Ganti Perusahaan
                  </div>
                  {companies.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        switchCompany(c.id);
                        setMobileOpen(false);
                      }}
                      className={`w-full text-left px-4 py-2.5 flex items-center justify-between ${
                        c.id === currentCompanyId
                          ? "bg-blue-50 text-blue-600 font-bold"
                          : "hover:bg-slate-50"
                      }`}
                    >
                      <span className="truncate">{c.name}</span>
                      {c.id === currentCompanyId && <span className="w-2 h-2 rounded-full bg-blue-600" />}
                    </button>
                  ))}
                  <div className="border-t border-slate-100 mt-1 pt-1 px-2">
                    {canAccess("companies") && <Link prefetch={false}
                      href="/perusahaan"
                      onClick={() => {
                        setCompanyDropdownOpen(false);
                        setMobileOpen(false);
                      }}
                      className="block px-3 py-1.5 text-slate-600 hover:bg-slate-50 rounded-lg"
                    >
                      Daftar Perusahaan
                    </Link>}
                    {canAccess("companies") && <button
                      type="button"
                      onClick={() => {
                        setCompanyDropdownOpen(false);
                        setShowNewCompany(true);
                        setMobileOpen(false);
                      }}
                      className="w-full text-left px-3 py-1.5 text-blue-600 font-semibold hover:bg-slate-50 rounded-lg"
                    >
                      + Tambah Perusahaan
                    </button>}
                  </div>
                </div>
              )}
            </div>

            {/* Navigation Menu */}
            <nav className="space-y-1">
              {/* Beranda (Yellow when active on /) */}
              <Link prefetch={false}
                href="/home"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("dashboard") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl font-semibold text-sm transition ${
                  pathname === "/home"
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <Home size={19} className={pathname === "/home" ? "text-yellow-300" : "text-white"} />
                <span>Beranda</span>
              </Link>

              <Link prefetch={false}
                href="/pesanan-masuk"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("pos") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl font-semibold text-sm transition ${pathname.startsWith("/pesanan-masuk") ? "text-yellow-300 font-bold" : "text-white/90 hover:text-white hover:bg-white/10"}`}
              >
                <ShoppingBag size={19} className={pathname.startsWith("/pesanan-masuk") ? "text-yellow-300" : "text-white"} />
                <span className="flex-1">Pesanan Masuk</span>
                <SelfOrderNavBadge />
              </Link>

              {/* Penjualan (Expandable) */}
              <div className={canAccess("sales") ? "" : "hidden"}>
                <button
                  type="button"
                  onClick={() => setSalesOpen((v) => !v)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                    pathname.startsWith("/penjualan")
                      ? "text-yellow-300 font-bold"
                      : "text-white/90 hover:text-white hover:bg-white/10"
                  }`}
                >
                  <div className="flex items-center gap-3.5">
                    <ShoppingBag size={19} className={pathname.startsWith("/penjualan") ? "text-yellow-300" : "text-white"} />
                    <span>Penjualan</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`transition-transform duration-200 ${salesOpen ? "rotate-180 text-white" : "text-white/70"}`}
                  />
                </button>
                {salesOpen && (
                  <div className="pl-10 pr-2 py-1 space-y-1">
                    {visibleSalesItems.map((item) => (
                      <Link prefetch={false}
                        key={item.label}
                        href={item.href}
                        onClick={() => setMobileOpen(false)}
                        className="block py-1.5 text-xs text-white/80 hover:text-white"
                      >
                        {item.label}
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              {/* Pembelian (Expandable) */}
              <div className={canAccess("purchases") ? "" : "hidden"}>
                <button
                  type="button"
                  onClick={() => setPurchaseOpen((v) => !v)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                    pathname.startsWith("/pembelian")
                      ? "text-yellow-300 font-bold"
                      : "text-white/90 hover:text-white hover:bg-white/10"
                  }`}
                >
                  <div className="flex items-center gap-3.5">
                    <ShoppingCart size={19} className={pathname.startsWith("/pembelian") ? "text-yellow-300" : "text-white"} />
                    <span>Pembelian</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`transition-transform duration-200 ${purchaseOpen ? "rotate-180 text-white" : "text-white/70"}`}
                  />
                </button>
                {purchaseOpen && (
                  <div className="pl-10 pr-2 py-1 space-y-1">
                    {visiblePurchaseItems.map((item) => (
                      <Link prefetch={false}
                        key={item.label}
                        href={item.href}
                        onClick={() => setMobileOpen(false)}
                        className="block py-1.5 text-xs text-white/80 hover:text-white"
                      >
                        {item.label}
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              {/* Biaya */}
              <Link prefetch={false}
                href="/kehadiran"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("attendance") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${pathname.startsWith("/kehadiran") ? "text-yellow-300 font-bold" : "text-white/90 hover:text-white hover:bg-white/10"}`}
              >
                <UserCheck size={19} className={pathname.startsWith("/kehadiran") ? "text-yellow-300" : "text-white"} />
                <span>Kehadiran</span>
              </Link>
              <Link prefetch={false}
                href="/penggajian"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("payroll") && !HIDDEN_NAV_HREFS.has("/penggajian") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${pathname.startsWith("/penggajian") ? "text-yellow-300 font-bold" : "text-white/90 hover:text-white hover:bg-white/10"}`}
              >
                <Banknote size={19} className={pathname.startsWith("/penggajian") ? "text-yellow-300" : "text-white"} />
                <span>Penggajian</span>
              </Link>
              <Link prefetch={false}
                href="/riwayat-shift"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("shifts") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${pathname.startsWith("/riwayat-shift") ? "text-yellow-300 font-bold" : "text-white/90 hover:text-white hover:bg-white/10"}`}
              >
                <History size={19} className={pathname.startsWith("/riwayat-shift") ? "text-yellow-300" : "text-white"} />
                <span>Riwayat Shift</span>
              </Link>

              {/* Biaya */}
              <Link prefetch={false}
                href="/biaya"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("expenses") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  pathname.startsWith("/biaya")
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <Wallet size={19} className={pathname.startsWith("/biaya") ? "text-yellow-300" : "text-white"} />
                <span>Biaya</span>
              </Link>

              {/* Produk */}
              <Link prefetch={false}
                href="/produk"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("products") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  isCatalog
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <Package size={19} className={isCatalog ? "text-yellow-300" : "text-white"} />
                <span>Produk &amp; Resep</span>
              </Link>

              {/* Inventori */}
              <Link prefetch={false}
                href="/inventori"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("inventory") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  pathname.startsWith("/inventori")
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <Boxes size={19} className={pathname.startsWith("/inventori") ? "text-yellow-300" : "text-white"} />
                <span>Inventori</span>
              </Link>

              {/* Resep Menu */}
              <Link prefetch={false}
                href="/resep"
                onClick={() => setMobileOpen(false)}
                className={`${!grouped && canAccess("recipes") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  pathname.startsWith("/resep")
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <ChefHat size={19} className={pathname.startsWith("/resep") ? "text-yellow-300" : "text-white"} />
                <span>Resep Menu</span>
              </Link>

              {/* Pusat Harga */}
              <Link prefetch={false}
                href="/pusat-harga"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("products") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  isPricing
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <Tag size={19} className={isPricing ? "text-yellow-300" : "text-white"} />
                <span>Harga &amp; Promo</span>
              </Link>

              {/* Konversi Satuan */}
              <Link prefetch={false}
                href="/konversi"
                onClick={() => setMobileOpen(false)}
                className={`${!grouped && canAccess("conversions") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  pathname.startsWith("/konversi")
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <ArrowRightLeft size={19} className={pathname.startsWith("/konversi") ? "text-yellow-300" : "text-white"} />
                <span>Konversi Satuan</span>
              </Link>

              {/* Laporan */}
              <Link prefetch={false}
                href="/laporan"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("reports") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  pathname.startsWith("/laporan")
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <BarChart3 size={19} className={pathname.startsWith("/laporan") ? "text-yellow-300" : "text-white"} />
                <span>Laporan</span>
              </Link>

              {/* Kas & Bank */}
              <Link prefetch={false}
                href="/kas-bank"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("cashBank") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  pathname.startsWith("/kas-bank")
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <CreditCard size={19} className={pathname.startsWith("/kas-bank") ? "text-yellow-300" : "text-white"} />
                <span>Kas &amp; Bank</span>
              </Link>

              {/* Akun */}
              <Link prefetch={false}
                href="/akun"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("accounts") && !HIDDEN_NAV_HREFS.has("/akun") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  pathname.startsWith("/akun")
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <BookOpen size={19} className={pathname.startsWith("/akun") ? "text-yellow-300" : "text-white"} />
                <span>Akun</span>
              </Link>

              {/* Aset Tetap */}
              <Link prefetch={false}
                href="/akun"
                onClick={() => setMobileOpen(false)}
                className={`${"hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  pathname === "/aset-tetap"
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <Building2 size={19} className={pathname === "/aset-tetap" ? "text-yellow-300" : "text-white"} />
                <span>Aset Tetap</span>
              </Link>

              {/* Kontak */}
              <Link prefetch={false}
                href="/kontak"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("contacts") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  pathname.startsWith("/kontak")
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <Users size={19} className={pathname.startsWith("/kontak") ? "text-yellow-300" : "text-white"} />
                <span>Kontak</span>
              </Link>

              {/* Pengaturan Promo */}
              <Link prefetch={false}
                href="/pengaturan/promo"
                onClick={() => setMobileOpen(false)}
                className={`${!grouped && canAccess("channelSettings") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  pathname.startsWith("/pengaturan/promo")
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <Tag size={19} className={pathname.startsWith("/pengaturan/promo") ? "text-yellow-300" : "text-white"} />
                <span>Harga &amp; Promo</span>
              </Link>

              <Link prefetch={false}
                href="/pengaturan/pemetaan-pembayaran"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("paymentMapping") && !HIDDEN_NAV_HREFS.has("/pengaturan/pemetaan-pembayaran") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  pathname.startsWith("/pengaturan/pemetaan-pembayaran")
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <CreditCard size={19} className={pathname.startsWith("/pengaturan/pemetaan-pembayaran") ? "text-yellow-300" : "text-white"} />
                <span>Pemetaan Pembayaran</span>
              </Link>

              {/* Pengaturan */}
              {isOwner && (
                <Link prefetch={false}
                  href="/pengaturan/karyawan"
                  onClick={() => setMobileOpen(false)}
                  className={`flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                    pathname.startsWith("/pengaturan/karyawan")
                      ? "text-yellow-300 font-bold"
                      : "text-white/90 hover:text-white hover:bg-white/10"
                  }`}
                >
                  <Users size={19} className={pathname.startsWith("/pengaturan/karyawan") ? "text-yellow-300" : "text-white"} />
                  <span>Karyawan</span>
                </Link>
              )}
              <Link prefetch={false}
                href="/pengaturan"
                onClick={() => setMobileOpen(false)}
                className={`${canAccess("settings") ? "" : "hidden"} flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
                  pathname.startsWith("/pengaturan")
                    ? "text-yellow-300 font-bold"
                    : "text-white/90 hover:text-white hover:bg-white/10"
                }`}
              >
                <Settings size={19} className={pathname.startsWith("/pengaturan") ? "text-yellow-300" : "text-white"} />
                <span>Pengaturan</span>
              </Link>
            </nav>
          </div>

          {/* Drawer Footer with Logout */}
          <div className="p-4 border-t border-white/10 mt-auto">
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-white/90 hover:text-white hover:bg-white/10 transition"
            >
              <LogOut size={18} />
              <span>Keluar</span>
            </button>
          </div>
        </aside>
      </div>
      )}

      {/* Desktop Sidebar */}
      <aside className={`kledo-sidebar print:hidden hidden lg:flex ${collapsed ? "is-collapsed" : ""}`}>
        <div className="kledo-brand-row">
          <div className="kledo-logo">
            {collapsed ? (
              <>
                K<span>K</span>
              </>
            ) : (
              <>
                KAS<span>KU</span>
              </>
            )}
          </div>
          {!collapsed && (
            <div className="kledo-company-block">
              <strong>{companyName}</strong>
              <span>UMKM Cloud</span>
            </div>
          )}
          <button
            type="button"
            className="kledo-collapse-btn"
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Perluas sidebar" : "Ciutkan sidebar"}
            title={collapsed ? "Perluas sidebar" : "Ciutkan sidebar"}
          >
            <PanelLeft size={16} />
          </button>
          <button className="kledo-sidebar-close" onClick={() => setMobileOpen(false)} aria-label="Tutup menu">
            <ChevronRight size={18} />
          </button>
        </div>

        {!collapsed && (
          <div className="kledo-search">
            <Search size={15} />
            <input
              type="text"
              value={menuQuery}
              onChange={(e) => setMenuQuery(e.target.value)}
              placeholder="Cari menu..."
              aria-label="Cari menu"
            />
          </div>
        )}

        <nav className="kledo-sidebar-nav">
          {(!q || "beranda".includes(q)) && (
            <Link prefetch={false}
              href="/home"
              title={collapsed ? "Beranda" : undefined}
              className={`kledo-nav-item ${pathname === "/home" ? "kledo-nav-item-active" : ""}`}
            >
              <IconBeranda />
              {!collapsed && <span>Beranda</span>}
            </Link>
          )}

          {showSales && (
            <>
              <button
                type="button"
                title={collapsed ? "Penjualan" : undefined}
                className={`kledo-nav-item kledo-section-trigger ${pathname.startsWith("/penjualan") ? "kledo-nav-item-active" : ""}`}
                onClick={() => {
                  if (collapsed) {
                    router.push("/penjualan");
                  } else {
                    setSalesOpen((value) => !value);
                  }
                }}
              >
                <span className="kledo-nav-leading">
                  <IconPenjualan />
                  {!collapsed && <span>Penjualan</span>}
                </span>
                {collapsed ? (
                  <ChevronDown size={11} className="kledo-collapsed-chevron" />
                ) : salesOpen ? (
                  <ChevronDown size={15} />
                ) : (
                  <ChevronRight size={15} />
                )}
              </button>

              {!collapsed && salesOpen && (
                <div className="kledo-subnav">
                  {visibleSalesItems.map(({ label, Icon, href }) => (
                    <Link prefetch={false}
                      key={label}
                      href={href}
                      className={`kledo-subnav-item ${pathname === href ? "kledo-subnav-active" : ""}`}
                    >
                      <Icon />
                      <span>{label}</span>
                    </Link>
                  ))}
                </div>
              )}
            </>
          )}

          {showPurchases && (
            <>
              <button
                type="button"
                title={collapsed ? "Pembelian" : undefined}
                className={`kledo-nav-item kledo-section-trigger ${pathname.startsWith("/pembelian") ? "kledo-nav-item-active" : ""}`}
                onClick={() => {
                  if (collapsed) {
                    router.push("/pembelian");
                  } else {
                    setPurchaseOpen((value) => !value);
                  }
                }}
              >
                <span className="kledo-nav-leading">
                  <IconPembelian />
                  {!collapsed && <span>Pembelian</span>}
                </span>
                {collapsed ? (
                  <ChevronDown size={11} className="kledo-collapsed-chevron" />
                ) : purchaseOpen ? (
                  <ChevronDown size={15} />
                ) : (
                  <ChevronRight size={15} />
                )}
              </button>

              {!collapsed && purchaseOpen && (
                <div className="kledo-subnav">
                  {visiblePurchaseItems.map(({ label, Icon, href }) => (
                    <Link prefetch={false}
                      key={label}
                      href={href}
                      className={`kledo-subnav-item ${pathname === href ? "kledo-subnav-active" : ""}`}
                    >
                      <Icon />
                      <span>{label}</span>
                    </Link>
                  ))}
                </div>
              )}
            </>
          )}

          {filteredNav.map(({ href, label, Icon }) => (
            <Link prefetch={false}
              key={href}
              href={href}
              title={collapsed ? label : undefined}
              className={`kledo-nav-item ${(href === "/produk" ? isCatalog : href === "/pusat-harga" ? isPricing : pathname.startsWith(href)) ? "kledo-nav-item-active" : ""}`}
            >
              <Icon />
              {!collapsed && <span>{label}</span>}
              {href === "/pesanan-masuk" && <SelfOrderNavBadge className="ml-auto" />}
            </Link>
          ))}
          <Link prefetch={false}
            href="/kontak"
            title={collapsed ? "Kontak" : undefined}
            className={`${canAccess("contacts") ? "kledo-nav-item" : "hidden"} ${pathname.startsWith("/kontak") ? "kledo-nav-item-active" : ""}`}
          >
            <IconKontak />
            {!collapsed && <span>Kontak</span>}
          </Link>
          <Link prefetch={false}
            href="/pengaturan"
            title={collapsed ? "Pengaturan" : undefined}
            className={`${canAccess("settings") ? "kledo-nav-item" : "hidden"} ${pathname.startsWith("/pengaturan") ? "kledo-nav-item-active" : ""}`}
          >
            <IconPengaturan />
            {!collapsed && <span>Pengaturan</span>}
          </Link>
          <Link prefetch={false}
            href="/pengaturan/pemetaan-pembayaran"
            title={collapsed ? "Pemetaan Pembayaran" : undefined}
            className={`${canAccess("paymentMapping") && !HIDDEN_NAV_HREFS.has("/pengaturan/pemetaan-pembayaran") ? "kledo-nav-item" : "hidden"} ${pathname.startsWith("/pengaturan/pemetaan-pembayaran") ? "kledo-nav-item-active" : ""}`}
          >
            <CreditCard size={18} />
            {!collapsed && <span>Pemetaan Pembayaran</span>}
          </Link>
          {isOwner && (
            <Link prefetch={false}
              href="/pengaturan/karyawan"
              title={collapsed ? "Karyawan" : undefined}
              className={`kledo-nav-item ${pathname.startsWith("/pengaturan/karyawan") ? "kledo-nav-item-active" : ""}`}
            >
              <Users size={18} />
              {!collapsed && <span>Karyawan</span>}
            </Link>
          )}
        </nav>

        <div className="kledo-sidebar-bottom">
          <div className="kledo-profile">
            <div className="kledo-avatar" title={collapsed ? `${userName} (${companyName})` : undefined}>
              {userName.slice(0, 1).toUpperCase()}
            </div>
            {!collapsed && (
              <div>
                <strong>{userName}</strong>
                <span>{companyName}</span>
              </div>
            )}
            <button onClick={handleLogout} aria-label="Keluar" title="Keluar">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="kledo-main-column">
        {/* Mobile Header (Royal Blue Kledo Style - Matches Screenshot 1) */}
        <header className={`lg:hidden bg-[#1d4ed8] text-white px-3 py-3 items-center gap-3 sticky top-0 z-30 print:hidden ${isOwner && pathname === "/home" ? "hidden" : "flex"}`}>
          {isOwner ? (
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="p-1 -ml-1 rounded-lg text-white hover:bg-white/10 active:scale-95 transition"
              aria-label="Buka menu"
            >
              <Menu size={24} />
            </button>
          ) : null}
          <div className="min-w-0 flex-1">
            <div className="truncate text-xl font-extrabold leading-tight tracking-tight">
              {pathname === "/home" ? companyName : getBreadcrumbTrail(pathname).at(-1)?.label ?? "KASKU"}
            </div>
            <div className="truncate text-xs text-blue-100">{companyName}</div>
          </div>
          <div ref={mobileAccountMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setAccountMenuOpen((open) => !open)}
              aria-expanded={accountMenuOpen}
              aria-label="Menu akun"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-white/30 bg-white/15 text-sm font-bold text-white hover:bg-white/25 active:scale-95 transition"
            >
              {userName.slice(0, 1).toUpperCase()}
            </button>
            {accountMenuOpen && (
              <div className="absolute right-0 top-full mt-2 max-h-[70vh] w-64 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-2 text-slate-800 shadow-xl z-50">
                <div className="border-b border-slate-100 px-3 py-2">
                  <p className="truncate text-sm font-bold text-slate-900">{userName}</p>
                  <p className="truncate text-xs text-slate-500">{companyName}</p>
                </div>
                {[
                  { label: "Kehadiran", href: "/kehadiran", Icon: UserCheck },
                  { label: "Pengaturan", href: "/pengaturan", Icon: Settings },
                ].map(({ label, href, Icon }) => (
                  <Link prefetch={false} key={href} href={href} onClick={() => setAccountMenuOpen(false)} className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50">
                    <Icon size={16} className="shrink-0" />
                    <span className="flex-1">{label}</span>
                  </Link>
                ))}
                {isOwner && (
                  <>
                    <p className="px-3 pb-1 pt-3 text-[11px] font-extrabold tracking-wide text-slate-400">MENU OWNER</p>
                    {[
                      { label: "Akun", href: "/akun", Icon: BookOpen },
                      { label: "Jurnal Umum", href: "/jurnal", Icon: BookOpen },
                      { label: "Laporan", href: "/laporan", Icon: BarChart3 },
                      { label: "Produk & Resep", href: "/produk", Icon: ChefHat },
                      { label: "Pemetaan Pembayaran", href: "/pengaturan/pemetaan-pembayaran", Icon: CreditCard },
                      { label: "Daftar Perusahaan", href: "/perusahaan", Icon: Building2 },
                      { label: "Penggajian", href: "/penggajian", Icon: Banknote },
                      { label: "Harga & Promo", href: "/pusat-harga", Icon: Tag },
                    ].map(({ label, href, Icon }) => (
                      <Link prefetch={false} key={href} href={href} onClick={() => setAccountMenuOpen(false)} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50">
                        <Icon size={16} className="shrink-0" />
                        <span className="flex-1">{label}</span>
                      </Link>
                    ))}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  disabled={loggingOut}
                  className="mt-1.5 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                >
                  <LogOut size={16} className="shrink-0" />
                  <span className="flex-1">{loggingOut ? "Memproses…" : "Keluar"}</span>
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Desktop Header */}
        <header className="kledo-topbar hidden lg:flex print:hidden">
          <button className="kledo-menu-button" onClick={() => setMobileOpen(true)} aria-label="Buka menu">
            <Menu size={20} />
          </button>

          <div className="kledo-quick-actions">
            {canAccess("sales") && <Link prefetch={false} href="/penjualan" className="kledo-quick-action">
              <IconPenjualan />
              <span>Jual</span>
            </Link>}
            {canAccess("purchases") && <Link prefetch={false} href="/pembelian" className="kledo-quick-action">
              <IconPembelian />
              <span>Beli</span>
            </Link>}
            {canAccess("expenses") && <Link prefetch={false} href="/biaya" className="kledo-quick-action">
              <IconBiaya />
              <span>Biaya</span>
            </Link>}
            {canAccess("pos") && <Link prefetch={false} href="/kasir" className="kledo-quick-action">
              <IconKasBank />
              <span>Kasir</span>
            </Link>}
          </div>

          <div className="kledo-topbar-spacer" />

          <div className="relative">
            <button
              type="button"
              onClick={toggleCompanyDropdown}
              className="kledo-topbar-company cursor-pointer hover:text-blue-600"
            >
              {companyName}
              <ChevronDown size={14} />
            </button>
            {companyDropdownOpen && (
              <div className="absolute right-0 mt-2 w-60 bg-white rounded-xl border border-slate-200 shadow-lg py-1.5 z-40 text-sm">
                {companies.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => switchCompany(c.id)}
                    className={`w-full text-left px-4 py-2.5 transition truncate ${
                      c.id === currentCompanyId
                        ? "bg-blue-50 text-blue-600 font-semibold"
                        : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
                <div className="border-t border-slate-100 mt-1 pt-1">
                  {canAccess("companies") && <Link prefetch={false}
                    href="/perusahaan"
                    onClick={() => setCompanyDropdownOpen(false)}
                    className="block w-full text-left px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Daftar Perusahaan
                  </Link>}
                  {canAccess("companies") && <button
                    type="button"
                    onClick={() => {
                      setCompanyDropdownOpen(false);
                      setShowNewCompany(true);
                    }}
                    className="w-full text-left px-4 py-2 text-xs font-semibold text-blue-600 hover:bg-slate-50"
                  >
                    + Tambah Perusahaan
                  </button>}
                </div>
              </div>
            )}
          </div>
          <button type="button" className="kledo-language">
            ID <ChevronDown size={12} />
          </button>
          <button type="button" className="kledo-top-icon" aria-label="Bantuan">
            <CircleHelp size={17} />
          </button>
          <button type="button" className="kledo-top-icon kledo-notification" aria-label="Notifikasi">
            <Bell size={17} />
            <i />
          </button>
          <div className="kledo-theme-toggle" aria-hidden="true">
            <span />
            <Sun size={14} />
          </div>
          <div ref={desktopAccountMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setAccountMenuOpen((open) => !open)}
              aria-expanded={accountMenuOpen}
              aria-label="Menu akun"
              title={`${userName} — Klik untuk keluar & tutup shift`}
              className="kledo-top-avatar cursor-pointer border-0 transition hover:ring-2 hover:ring-blue-500/30"
            >
              {userName.slice(0, 1).toUpperCase()}
            </button>
            {accountMenuOpen && (
              <div className="absolute right-0 top-full mt-2 w-64 rounded-2xl border border-slate-200 bg-white p-2 text-slate-800 shadow-xl z-50">
                <div className="border-b border-slate-100 px-3 py-2">
                  <p className="truncate text-sm font-bold text-slate-900">{userName}</p>
                  <p className="truncate text-xs text-slate-500">{companyName}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  disabled={loggingOut}
                  className="mt-1.5 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                >
                  <LogOut size={16} className="shrink-0" />
                  <span className="flex-1">{loggingOut ? "Memproses…" : "Keluar / Tutup Shift"}</span>
                </button>
              </div>
            )}
          </div>
        </header>

        {isDemo && (
          <div className="kledo-demo-banner print:hidden">
            <span>
              <strong>Mode Data Demo:</strong> Anda sedang melihat data contoh KASKU. Hapus data demo saat siap mencatat pembukuan asli.
            </span>
            <button onClick={handleClearDemo} disabled={clearingDemo} className="kledo-demo-button">
              <Trash2 className="w-3.5 h-3.5" />
              {clearingDemo ? "Menghapus..." : "Hapus Data Demo"}
            </button>
          </div>
        )}

        <main className={`kledo-content ${!isOwner ? "employee-bottom-nav-content" : ""} ${pathname === "/home" ? "p-0! lg:p-6!" : ""}`}>
          {pathname !== "/" && (
            <div className="kledo-breadcrumb hidden lg:flex print:hidden">
              <div className="flex min-w-0 items-center gap-2.5">
                <Link prefetch={false} href="/home">Beranda</Link>
                {getBreadcrumbTrail(pathname).map((item) => (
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
              {desktopBackHref && (
                <Link prefetch={false} href={desktopBackHref} className="inline-flex h-[38px] w-[104px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-orange-500 text-sm font-semibold text-white transition hover:bg-orange-600">
                  <ArrowLeft size={16} /> Kembali
                </Link>
              )}
            </div>
          )}
          {sectionTabs.length > 1 && (
            <nav aria-label={isCatalog ? "Produk dan resep" : "Harga dan promo"}
              className="mb-4 flex gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1">
              {sectionTabs.map(tab => (
                <Link prefetch={false} key={tab.href} href={tab.href}
                  aria-current={pathname === tab.href ? "page" : undefined}
                  className={`whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold ${pathname === tab.href ? "bg-white text-blue-700 shadow-sm" : "text-slate-600 hover:bg-white/60"}`}>
                  {tab.label}
                </Link>
              ))}
            </nav>
          )}
          {children}
        </main>
      </div>

      {showNewCompany && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900">Tambah Perusahaan Baru</h2>
            <form onSubmit={createCompany} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nama Perusahaan
                </label>
                <input
                  required
                  value={newCompanyName}
                  onChange={(e) => setNewCompanyName(e.target.value)}
                  placeholder="Contoh: PT Sarana Berusaha"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={newCompanyDemo}
                  onChange={(e) => setNewCompanyDemo(e.target.checked)}
                />
                <span>Sertakan data demo</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewCompany(false)}
                  className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700"
                >
                  Buat & Beralih
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
