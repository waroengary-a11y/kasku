"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { EmployeeBottomNav } from "@/components/EmployeeBottomNav";

interface EmployeeNavigationContextValue {
  navigationSession: NavigationSession | null;
  registerLogoutHandler: (handler: () => void | Promise<void>) => () => void;
  setBottomNavHidden: (hidden: boolean) => void;
  setBottomNavLogoutError: (message: string) => void;
}

export interface NavigationSession {
  isOwner: boolean;
  permissions: string;
}

const EmployeeNavigationContext = createContext<EmployeeNavigationContextValue | null>(null);

// Cache session navigasi di sessionStorage supaya bottom nav langsung muncul
// dari cache saat pindah halaman / reload, tanpa menunggu fetch ke server.
// Cache hanya berisi isOwner + permissions (bukan token), dan tetap divalidasi
// ulang di background kalau sudah lebih dari 60 detik.
const NAV_SESSION_CACHE_KEY = "kasku:nav-session";

export function useEmployeeNavigation() {
  const context = useContext(EmployeeNavigationContext);
  if (!context) throw new Error("EmployeeNavigationProvider belum dipasang di layout.");
  return context;
}

export function EmployeeNavigationProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [navigationSession, setNavigationSession] = useState<NavigationSession | null>(null);
  const navigationSessionRef = useRef<NavigationSession | null>(null);
  const [bottomNavHidden, setBottomNavHidden] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const logoutHandlerRef = useRef<(() => void | Promise<void>) | null>(null);
  const sessionRequestRef = useRef(0);
  const isFetchingRef = useRef(false);
  const lastFetchedAtRef = useRef(0);
  // Negative cache: fetch sesi gagal (401/5xx/jaringan) tidak diulang
  // tiap pindah halaman selama 45 detik. Jalur force (event refresh
  // sesudah login) tetap bypass; cache dibersihkan di halaman publik
  // supaya login berikutnya langsung fetch sesi baru.
  const lastFailedAtRef = useRef(0);

  const refreshNavigationSession = useCallback(async (force = false) => {
    if (isFetchingRef.current) return;
    // Jangan fetch ulang kalau session sudah ada dan baru saja di-fetch (<30 detik).
    // Pindah halaman tidak boleh memicu fetch baru selama session masih segar.
    if (!force && navigationSessionRef.current && Date.now() - lastFetchedAtRef.current < 30000) return;
    if (!force && Date.now() - lastFailedAtRef.current < 45000) return;
    isFetchingRef.current = true;
    const requestId = ++sessionRequestRef.current;
    try {
      const response = await fetch("/api/auth/session", { cache: "no-store" });
      if (requestId !== sessionRequestRef.current) return;
      if (response.status === 401) {
        navigationSessionRef.current = null;
        lastFetchedAtRef.current = 0;
        lastFailedAtRef.current = Date.now();
        setNavigationSession(null);
        try {
          sessionStorage.removeItem(NAV_SESSION_CACHE_KEY);
        } catch {
          // Abaikan kalau sessionStorage tidak tersedia.
        }
        return;
      }
      if (!response.ok) {
        lastFailedAtRef.current = Date.now();
        return;
      }
      const data = await response.json();
      if (requestId !== sessionRequestRef.current) return;
      if (!data?.user) {
        lastFailedAtRef.current = Date.now();
        return;
      }
      const nextSession = {
        isOwner: data.roleName === "Owner",
        permissions: typeof data.permissions === "string" ? data.permissions : "{}",
      };
      navigationSessionRef.current = nextSession;
      lastFetchedAtRef.current = Date.now();
      lastFailedAtRef.current = 0;
      setNavigationSession(nextSession);
      try {
        sessionStorage.setItem(
          NAV_SESSION_CACHE_KEY,
          JSON.stringify({ ...nextSession, fetchedAt: lastFetchedAtRef.current }),
        );
      } catch {
        // Abaikan kalau sessionStorage tidak tersedia.
      }
    } catch {
      lastFailedAtRef.current = Date.now();
      // Keep the last known navigation while a route's session refresh is unavailable.
    } finally {
      isFetchingRef.current = false;
    }
  }, []);

  const registerLogoutHandler = useCallback((handler: () => void | Promise<void>) => {
    logoutHandlerRef.current = handler;
    return () => {
      if (logoutHandlerRef.current === handler) logoutHandlerRef.current = null;
    };
  }, []);

  // Halaman publik (menu self order, tracking, login, daftar) tidak
  // fetch sesi sama sekali: bottom nav karyawan bukan untuk pengunjung,
  // dan fetch-nya membakar request Worker per pengunjung (audit kuota
  // 2026-12-21). Di Pages halaman ini statis, API-nya tetap dihitung.
  const isPublicPath =
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/daftar" ||
    pathname.startsWith("/tracking");

  useEffect(() => {
    if (isPublicPath) {
      navigationSessionRef.current = null;
      lastFetchedAtRef.current = 0;
      lastFailedAtRef.current = 0;
      try {
        sessionStorage.removeItem(NAV_SESSION_CACHE_KEY);
      } catch {
        // Abaikan kalau sessionStorage tidak tersedia.
      }
      return;
    }
    // Fetch hanya kalau session belum diketahui sama sekali. Pindah halaman
    // tidak memicu fetch ulang: session terakhir yang diketahui tetap dipakai
    // supaya bottom nav tidak berkedip / kembali ke skeleton.
    if (!navigationSessionRef.current) {
      // Seed dari cache supaya bottom nav langsung muncul, lalu validasi
      // di background kalau cache sudah lebih dari 60 detik.
      try {
        const raw = sessionStorage.getItem(NAV_SESSION_CACHE_KEY);
        if (raw) {
          const cached = JSON.parse(raw) as NavigationSession & { fetchedAt?: number };
          if (cached && typeof cached.isOwner === "boolean" && typeof cached.permissions === "string") {
            navigationSessionRef.current = { isOwner: cached.isOwner, permissions: cached.permissions };
            lastFetchedAtRef.current = typeof cached.fetchedAt === "number" ? cached.fetchedAt : 0;
            setNavigationSession(navigationSessionRef.current);
            if (Date.now() - lastFetchedAtRef.current < 60000) return;
          }
        }
      } catch {
        // Cache rusak / tidak tersedia: lanjut fetch seperti biasa.
      }
      void refreshNavigationSession();
    }
  }, [pathname, isPublicPath, refreshNavigationSession]);
  useEffect(() => {
    const refresh = () => { void refreshNavigationSession(true); };
    window.addEventListener("kasku:refresh-navigation-session", refresh);
    return () => window.removeEventListener("kasku:refresh-navigation-session", refresh);
  }, [refreshNavigationSession]);

  const handleLogout = async () => {
    const handler = logoutHandlerRef.current;
    if (!handler || loggingOut) return;
    setLoggingOut(true);
    setLogoutError("");
    try {
      await handler();
    } catch {
      setLogoutError("Tidak dapat keluar. Periksa koneksi lalu coba lagi.");
    } finally {
      setLoggingOut(false);
    }
  };

  const effectiveNavigationSession = isPublicPath ? null : navigationSession;

  // Keputusan user 21 Des 2026: layar Kasir TANPA navbar bawah,
  // kembali ke Home lewat tombol panah di header kasir. Home dan
  // menu lain navbar tetap ada.
  const showNavigation = Boolean(
    effectiveNavigationSession &&
    pathname !== "/kasir" &&
    (!effectiveNavigationSession.isOwner || pathname === "/pesanan-masuk") &&
    !bottomNavHidden,
  );

  return (
    <EmployeeNavigationContext.Provider
      value={{
        navigationSession: effectiveNavigationSession,
        registerLogoutHandler,
        setBottomNavHidden,
        setBottomNavLogoutError: setLogoutError,
      }}
    >
      {children}
      {showNavigation && effectiveNavigationSession && (
        <EmployeeBottomNav
          permissions={effectiveNavigationSession.permissions}
          isOwner={effectiveNavigationSession.isOwner}
          onLogout={() => void handleLogout()}
          loggingOut={loggingOut}
          logoutError={logoutError}
        />
      )}
    </EmployeeNavigationContext.Provider>
  );
}
