"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { useEmployeeNavigation } from "@/components/EmployeeNavigationProvider";

// Shell ringan khusus kasir: hanya header simpel + konten.
// Sengaja tidak memakai AppShell (1.232 baris) supaya beranda kasir
// di HP tidak ikut memuat sidebar desktop, drawer owner, company
// switcher, dan search menu. Bottom nav tetap disediakan oleh
// EmployeeNavigationProvider di layout.
export function CashierShell({
  companyName,
  userName,
  children,
}: {
  companyName: string;
  userName: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const { registerLogoutHandler } = useEmployeeNavigation();
  const [loggingOut, setLoggingOut] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);

  const handleLogout = useCallback(async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const response = await fetch("/api/auth/session", { method: "POST" });
      if (response.status === 409) {
        try {
          sessionStorage.setItem("kasku_close_shift_before_logout", "1");
        } catch {
          // Abaikan kalau sessionStorage tidak tersedia.
        }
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
  }, [loggingOut, router]);

  useEffect(
    () => registerLogoutHandler(handleLogout),
    [registerLogoutHandler, handleLogout],
  );

  useEffect(() => {
    if (!accountMenuOpen) return;
    function handleOutsideClick(event: MouseEvent) {
      if (!accountMenuRef.current?.contains(event.target as Node)) {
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

  const initial = (userName || "K").slice(0, 1).toUpperCase();

  return (
    <div className="min-h-screen bg-[#eef2ff] text-slate-900 lg:bg-slate-50">
      <header className="sticky top-0 z-40 hidden border-b border-slate-200 bg-white/95 backdrop-blur lg:block">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-900">{companyName}</p>
            <p className="truncate text-xs text-slate-500">{userName}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
              Kasir
            </span>
            <div ref={accountMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setAccountMenuOpen((open) => !open)}
                aria-expanded={accountMenuOpen}
                aria-label="Menu akun"
                title={`${userName} — Klik untuk keluar & tutup shift`}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white transition hover:bg-blue-700 active:scale-95"
              >
                {initial}
              </button>
              {accountMenuOpen && (
                <div className="absolute right-0 top-full z-50 mt-2 w-60 rounded-2xl border border-slate-200 bg-white p-2 text-slate-800 shadow-xl">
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
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-0 pb-[104px] pt-0 lg:px-3 lg:pb-8 lg:pt-4">{children}</main>
    </div>
  );
}
