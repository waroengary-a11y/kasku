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

  const refreshNavigationSession = useCallback(async () => {
    const requestId = ++sessionRequestRef.current;
    try {
      const response = await fetch("/api/auth/session", { cache: "no-store" });
      if (requestId !== sessionRequestRef.current) return;
      if (response.status === 401) {
        navigationSessionRef.current = null;
        setNavigationSession(null);
        return;
      }
      if (!response.ok) return;
      const data = await response.json();
      if (requestId !== sessionRequestRef.current) return;
      if (!data?.user) return;
      const nextSession = {
        isOwner: data.roleName === "Owner",
        permissions: typeof data.permissions === "string" ? data.permissions : "{}",
      };
      navigationSessionRef.current = nextSession;
      setNavigationSession(nextSession);
    } catch {
      // Keep the last known navigation while a route's session refresh is unavailable.
    }
  }, []);

  const registerLogoutHandler = useCallback((handler: () => void | Promise<void>) => {
    logoutHandlerRef.current = handler;
    return () => {
      if (logoutHandlerRef.current === handler) logoutHandlerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (pathname === "/login" || pathname === "/daftar") {
      navigationSessionRef.current = null;
      return;
    }
    if (!navigationSessionRef.current) {
      void refreshNavigationSession();
    }
  }, [pathname, refreshNavigationSession]);
  useEffect(() => {
    const refresh = () => { void refreshNavigationSession(); };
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

  const effectiveNavigationSession =
    pathname === "/login" || pathname === "/daftar" ? null : navigationSession;

  const showNavigation = Boolean(
    effectiveNavigationSession &&
    (!effectiveNavigationSession.isOwner || pathname === "/kasir") &&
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
