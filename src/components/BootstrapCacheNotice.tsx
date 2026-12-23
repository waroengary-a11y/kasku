"use client";

// Penanda halus saat layar Pages dirender dari cache bootstrap dan
// refresh latar sedang jalan / gagal. Dipasang sekali di layout
// Pages; useBootstrap mengirim event kasku:bootstrap-cache.
import { useEffect, useState } from "react";

export function BootstrapCacheNotice() {
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ text: string | null; error?: boolean }>).detail;
      if (timer) clearTimeout(timer);
      if (!detail?.text) {
        setNotice(null);
        return;
      }
      setNotice({ text: detail.text, error: !!detail.error });
      if (detail.error) timer = setTimeout(() => setNotice(null), 6000);
    };
    window.addEventListener("kasku:bootstrap-cache", handler);
    return () => {
      window.removeEventListener("kasku:bootstrap-cache", handler);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!notice) return null;
  return (
    <div
      role="status"
      className={`fixed bottom-20 left-1/2 z-[9998] -translate-x-1/2 rounded-full px-3 py-1.5 text-[11px] font-semibold shadow-lg lg:bottom-6 ${
        notice.error ? "bg-amber-100 text-amber-900" : "bg-slate-900/85 text-white"
      }`}
    >
      {notice.text}
    </div>
  );
}
