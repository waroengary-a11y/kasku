"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Home,
  ShoppingBag,
  ShoppingCart,
} from "lucide-react";
import { hasPagePermission, type PagePermission } from "@/lib/permissions";
import { SelfOrderNavBadge } from "@/components/SelfOrderPanel";

// Persis APK EmployeeBottomNav NAV_ITEMS: Belanja ikon tas, Kasir
// tengah ikon keranjang, Laporan membuka Riwayat Shift (bukan /laporan).
const kasirNavItems = [
  { label: "Beranda", href: "/home", Icon: Home, permission: "dashboard" as PagePermission },
  { label: "Belanja", href: "/pembelian", Icon: ShoppingBag, permission: "purchases" as PagePermission },
  { label: "Kasir", href: "/kasir", Icon: ShoppingCart, permission: "pos" as PagePermission },
  { label: "Pesanan", href: "/pesanan-masuk", Icon: ShoppingBag, permission: "pos" as PagePermission },
  { label: "Laporan", href: "/riwayat-shift", Icon: BarChart3, permission: "shifts" as PagePermission },
];

function matchesPath(pathname: string, href: string) {
  return href === "/home" ? pathname === "/home" : pathname === href || pathname.startsWith(`${href}/`);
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
  const permissionsPending = !isOwner && permissions === null;
  void onLogout;
  void loggingOut;

  if (permissionsPending) {
    return (
      <nav
        aria-label="Navigasi bawah"
        aria-busy="true"
        className="fixed inset-x-0 bottom-0 z-50 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-8 lg:hidden"
      >
        <div className="grid grid-cols-5 items-start gap-1 rounded-[28px] border border-slate-200 bg-white px-3 pb-1.5 pt-2 shadow-[0_4px_12px_rgba(15,23,42,0.12)]">{Array.from({ length: 5 }, (_, index) => (
          <span key={index} aria-hidden="true" className="flex min-w-0 flex-col items-center justify-center gap-1 px-1 py-2">
            <span className="h-5 w-5 rounded-md bg-slate-200" />
            <span className="h-2 w-10 rounded bg-slate-200" />
          </span>
        ))}</div>
      </nav>
    );
  }

  // Semua karyawan memakai navbar kasir yang sama seperti APK; item
  // tanpa izin jadi slot kosong supaya Kasir tetap di tengah. Owner
  // tidak memakai navbar bawah (navigasi lewat drawer) — provider
  // tidak merender komponen ini untuk owner.
  return (
    <>
      {logoutError && (
        <p
          role="alert"
          className="fixed inset-x-3 bottom-[calc(7rem+env(safe-area-inset-bottom))] z-[55] mx-auto max-w-lg rounded-xl bg-rose-50 px-3 py-2 text-center text-xs font-medium text-rose-700 shadow-lg lg:hidden"
        >
          {logoutError}
        </p>
      )}
      <nav aria-label="Navigasi bawah" className="fixed inset-x-0 bottom-0 z-50 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-8 lg:hidden">
        <div className="grid grid-cols-5 items-start gap-1 rounded-[28px] border border-slate-200 bg-white px-3 pb-1.5 pt-2 shadow-[0_4px_12px_rgba(15,23,42,0.12)]">
          {kasirNavItems.map(({ label, href, Icon, permission }) => {
            const allowed =
              hasPagePermission(permissions, permission) ||
              (href === "/home" && hasPagePermission(permissions, "pos"));
            if (!allowed) return <span key={href} aria-hidden="true" className="min-h-12" />;
            const active =
              href === "/pembelian"
                ? pathname.startsWith("/pembelian") || pathname.startsWith("/biaya")
                : matchesPath(pathname, href);
            const center = href === "/kasir";
            if (center) {
              return (
                <Link prefetch={false}
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  aria-label="Kasir"
                  className="-mt-[30px] flex min-w-0 flex-col items-center"
                >
                  <span className="flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-full bg-[#2563eb] text-white shadow-[0_4px_12px_rgba(15,23,42,0.2)]">
                    <Icon size={26} />
                    <span className="text-[11px] font-extrabold leading-none">{label}</span>
                  </span>
                  <span className="mt-1 h-2 w-2 rounded-full bg-[#2563eb]" />
                </Link>
              );
            }
            return (
              <Link prefetch={false}
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                aria-label={href === "/pesanan-masuk" ? "Pesanan Masuk" : label}
                className={`flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[11px] ${active ? "font-extrabold text-[#1d4ed8]" : "font-bold text-slate-500"}`}
              >
                <span className="relative">
                  <Icon size={22} strokeWidth={active ? 3 : 2} />
                  {href === "/pesanan-masuk" && (
                    <SelfOrderNavBadge className="absolute -right-3 -top-2 ring-2 ring-white" />
                  )}
                </span>
                <span className="max-w-full truncate">{label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
