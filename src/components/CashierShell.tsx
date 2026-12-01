"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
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
        router.push("/kasir");
        return;
      }
      if (!response.ok) return;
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

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-900">{companyName}</p>
            <p className="truncate text-xs text-slate-500">{userName}</p>
          </div>
          <span className="shrink-0 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
            Kasir
          </span>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-3 pb-28 pt-4 lg:pb-8">{children}</main>
    </div>
  );
}
