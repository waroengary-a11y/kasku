"use client";

import { useEffect } from "react";
import { WORKER_ORIGIN } from "@/lib/request-origin";

// Tracking pelanggan tidak dilayani Pages (perintah user
// 2026-12-26: self order hanya di Worker). _redirects sudah
// mengalihkan /tracking/* ke Worker; halaman ini jaring pengaman
// bila shell statis tetap tersaji: token yang sama diteruskan.
export default function TrackingShellPage() {
  useEffect(() => {
    const parts = window.location.pathname.split("/").filter(Boolean);
    const token = parts[0] === "tracking" ? parts[1] : undefined;
    window.location.replace(
      token
        ? `${WORKER_ORIGIN}/tracking/${encodeURIComponent(token)}`
        : `${WORKER_ORIGIN}/`
    );
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50">
      <p className="text-sm font-semibold text-slate-500">
        Mengalihkan ke halaman pelacakan…
      </p>
    </main>
  );
}
