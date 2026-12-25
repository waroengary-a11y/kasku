"use client";

import { useEffect } from "react";

// Root Pages BUKAN menu self order (perintah user 2026-12-26:
// self order hanya di Worker). Root hanya pintu masuk aplikasi:
// sudah login -> /home, belum login -> /login. Satu cek sesi,
// tanpa loop (kedua tujuan bukan root).
export default function HomePage() {
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let loggedIn = false;
      try {
        const res = await fetch("/api/auth/session", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json().catch(() => null)) as {
            user?: unknown;
          } | null;
          loggedIn = Boolean(data?.user);
        }
      } catch {
        loggedIn = false;
      }
      if (!cancelled) {
        window.location.replace(loggedIn ? "/home/" : "/login/");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50">
      <p className="text-sm font-semibold text-slate-500">Memuat KASKU…</p>
    </main>
  );
}
