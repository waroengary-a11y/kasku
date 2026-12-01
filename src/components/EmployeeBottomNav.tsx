"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowRightLeft,
  Banknote,
  BarChart3,
  BookOpen,
  Boxes,
  Building2,
  CreditCard,
  Ellipsis,
  Home,
  History,
  LogOut,
  Package,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Tag,
  UserCheck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { hasPagePermission, type PagePermission } from "@/lib/permissions";

interface MenuItem {
  label: string;
  shortLabel: string;
  href: string;
  permission: PagePermission;
  Icon: LucideIcon;
}

const menuItems: MenuItem[] = [
  { label: "Kasir POS", shortLabel: "Kasir", href: "/kasir", permission: "pos", Icon: Wallet },
  { label: "Beranda", shortLabel: "Beranda", href: "/", permission: "dashboard", Icon: Home },
  { label: "Penjualan", shortLabel: "Jual", href: "/penjualan", permission: "sales", Icon: ShoppingBag },
  { label: "Pembelian", shortLabel: "Beli", href: "/pembelian", permission: "purchases", Icon: ShoppingCart },
  { label: "Kehadiran", shortLabel: "Hadir", href: "/kehadiran", permission: "attendance", Icon: UserCheck },
  { label: "Penggajian", shortLabel: "Gaji", href: "/penggajian", permission: "payroll", Icon: Banknote },
  { label: "Riwayat Shift", shortLabel: "Shift", href: "/riwayat-shift", permission: "shifts", Icon: History },
  { label: "Biaya", shortLabel: "Biaya", href: "/biaya", permission: "expenses", Icon: Wallet },
  { label: "Produk", shortLabel: "Produk", href: "/produk", permission: "products", Icon: Package },
  { label: "Inventori", shortLabel: "Stok", href: "/inventori", permission: "inventory", Icon: Boxes },
  { label: "Resep Menu", shortLabel: "Resep", href: "/resep", permission: "recipes", Icon: Package },
  { label: "Konversi Satuan", shortLabel: "Satuan", href: "/konversi", permission: "conversions", Icon: ArrowRightLeft },
  { label: "Kontak", shortLabel: "Kontak", href: "/kontak", permission: "contacts", Icon: Users },
  { label: "Kas & Bank", shortLabel: "Kas/Bank", href: "/kas-bank", permission: "cashBank", Icon: CreditCard },
  { label: "Akun", shortLabel: "Akun", href: "/akun", permission: "accounts", Icon: BookOpen },
  { label: "Jurnal Umum", shortLabel: "Jurnal", href: "/jurnal", permission: "journals", Icon: BookOpen },
  { label: "Laporan", shortLabel: "Laporan", href: "/laporan", permission: "reports", Icon: BarChart3 },
  { label: "Pengaturan", shortLabel: "Atur", href: "/pengaturan", permission: "settings", Icon: Settings },
  { label: "Pemetaan Pembayaran", shortLabel: "Pemetaan", href: "/pengaturan/pemetaan-pembayaran", permission: "paymentMapping", Icon: CreditCard },
  { label: "Pengaturan Promo", shortLabel: "Promo", href: "/pengaturan/promo", permission: "channelSettings", Icon: Tag },
  { label: "Daftar Perusahaan", shortLabel: "Perusahaan", href: "/perusahaan", permission: "companies", Icon: Building2 },
];

function matchesPath(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export function EmployeeBottomNav({
  permissions,
  isOwner = false,
  onLogout,
  loggingOut = false,
  logoutError,
}: {
  permissions: string | null;
  isOwner?: boolean;
  onLogout: () => void;
  loggingOut?: boolean;
  logoutError?: string;
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const permissionsPending = !isOwner && permissions === null;
  const allowedItems = useMemo(
    () => permissionsPending ? [] : menuItems.filter((item) => isOwner || hasPagePermission(permissions, item.permission)),
    [isOwner, permissions, permissionsPending],
  );
  const primaryItems = allowedItems.slice(0, 3);
  const firstPrimarySlot = Math.floor((3 - primaryItems.length) / 2);
  const activeItem = [...allowedItems]
    .filter((item) => matchesPath(pathname, item.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
  const moreIsActive = Boolean(activeItem && !primaryItems.includes(activeItem));

  useEffect(() => setMenuOpen(false), [pathname, permissions, isOwner]);

  if (permissionsPending) {
    return (
      <nav
        aria-label="Navigasi bawah"
        aria-busy="true"
        className="fixed inset-x-0 bottom-0 z-50 grid grid-cols-5 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_22px_rgba(15,23,42,0.08)] backdrop-blur lg:hidden"
      >
        {Array.from({ length: 4 }, (_, index) => (
          <span key={index} aria-hidden="true" className="flex min-w-0 flex-col items-center justify-center gap-1 px-1 py-2">
            <span className="h-5 w-5 animate-pulse rounded-md bg-slate-200" />
            <span className="h-2 w-10 animate-pulse rounded bg-slate-200" />
          </span>
        ))}
        <button
          type="button"
          onClick={() => void onLogout()}
          disabled={loggingOut}
          aria-label="Keluar"
          className="flex min-w-0 flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] font-semibold text-slate-500 hover:text-rose-600 disabled:opacity-50"
        >
          <LogOut size={20} />
          <span>{loggingOut ? "Keluar…" : "Keluar"}</span>
        </button>
      </nav>
    );
  }

  return (
    <>
      {logoutError && (
        <p
          role="alert"
          className="fixed inset-x-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-[55] mx-auto max-w-lg rounded-xl bg-rose-50 px-3 py-2 text-center text-xs font-medium text-rose-700 shadow-lg lg:hidden"
        >
          {logoutError}
        </p>
      )}
      {menuOpen && (
        <div className="fixed inset-0 z-[70] lg:hidden" role="presentation">
          <button
            type="button"
            aria-label="Tutup menu"
            onClick={() => setMenuOpen(false)}
            className="absolute inset-0 bg-slate-950/35"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Menu karyawan"
            className="absolute inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] max-h-[68vh] overflow-y-auto rounded-t-3xl border border-slate-200 bg-white p-4 pb-5 shadow-2xl"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-slate-300" />
            <h2 className="mb-3 text-sm font-bold text-slate-900">Menu yang diizinkan</h2>
            <nav aria-label="Semua menu karyawan" className="grid grid-cols-2 gap-2">
              {allowedItems.map(({ label, href, Icon }) => {
                const active = activeItem?.href === href;
                return (
                  <Link
                    key={href}
                    href={href}
                    prefetch={false}
                    onClick={() => setMenuOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-12 items-center gap-2.5 rounded-xl border px-3 text-sm font-medium ${active ? "border-blue-200 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-700 hover:bg-slate-50"}`}
                  >
                    <Icon size={18} className="shrink-0" />
                    <span className="truncate">{label}</span>
                  </Link>
                );
              })}
            </nav>
            <button
              type="button"
              onClick={() => { setMenuOpen(false); onLogout(); }}
              disabled={loggingOut}
              className="mt-4 flex min-h-12 w-full items-center gap-3 rounded-xl border border-rose-100 px-3 text-sm font-semibold text-rose-600 disabled:opacity-50"
            >
              <LogOut size={18} />
              {loggingOut ? "Keluar…" : "Keluar dari akun"}
            </button>
          </section>
        </div>
      )}

      <nav aria-label="Navigasi bawah" className="fixed inset-x-0 bottom-0 z-50 grid grid-cols-5 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_22px_rgba(15,23,42,0.08)] backdrop-blur lg:hidden">
        {Array.from({ length: 3 }, (_, index) => {
          const item = primaryItems[index - firstPrimarySlot];
          if (!item) return <span key={`empty-${index}`} aria-hidden="true" />;
          const { shortLabel, href, Icon } = item;
          const active = activeItem?.href === href;
          return (
            <Link
              key={href}
              href={href}
              prefetch={false}
              aria-current={active ? "page" : undefined}
              className={`flex min-w-0 flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] font-semibold ${active ? "text-blue-700" : "text-slate-500 hover:text-slate-800"}`}
            >
              <Icon size={20} strokeWidth={active ? 2.5 : 2} />
              <span className="max-w-full truncate">{shortLabel}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMenuOpen((open) => !open)}
          aria-expanded={menuOpen}
          aria-label="Buka semua menu"
          className={`flex min-w-0 flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] font-semibold ${menuOpen || moreIsActive ? "text-blue-700" : "text-slate-500 hover:text-slate-800"}`}
        >
          <Ellipsis size={21} />
          <span>Menu</span>
        </button>
        <button
          type="button"
          onClick={() => void onLogout()}
          disabled={loggingOut}
          aria-label="Keluar"
          className="flex min-w-0 flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] font-semibold text-slate-500 hover:text-rose-600 disabled:opacity-50"
        >
          <LogOut size={20} />
          <span>{loggingOut ? "Keluar…" : "Keluar"}</span>
        </button>
      </nav>
    </>
  );
}
