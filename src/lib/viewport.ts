"use client";

import { useEffect, useState } from "react";

// Batas yang sama dengan breakpoint lg Tailwind dan aturan KASKU:
// di bawah 1024px tampilan mobile gaya APK, 1024px ke atas desktop.
// Lebar viewport adalah penentu tampilan Beranda owner, BUKAN
// User-Agent: HP dengan mode situs desktop / UA tidak dikenal tetap
// harus mendapat Beranda APK, dan cache lama tidak boleh menahan
// tampilan desktop di layar HP.
export const MOBILE_VIEWPORT_MAX_WIDTH = 1023;

export function isMobileViewportWidth(width: number): boolean {
  return width <= MOBILE_VIEWPORT_MAX_WIDTH;
}

export type HomePayloadView = "kasir" | "mobile" | "desktop";

// Kunci payload Beranda versi 2: entri cache lama (tanpa penanda
// view, bisa berisi payload desktop dari UA/cache sebelumnya) tidak
// pernah dibaca lagi.
export function homePayloadCacheKey(
  userId: string,
  companyId: string,
  view: HomePayloadView
): string {
  return `home-payload:v2:${userId}:${companyId}:${view}`;
}

/**
 * Ikuti lebar viewport saat ini, termasuk saat jendela diubah
 * ukurannya / HP diputar melewati batas 1024px.
 * `initial` dipakai render pertama (SSR/prerender) sebelum
 * matchMedia bisa dibaca di effect.
 */
export function useIsMobileViewport(initial: boolean): boolean {
  const [isMobile, setIsMobile] = useState(initial);

  useEffect(() => {
    const query = window.matchMedia(
      `(max-width: ${MOBILE_VIEWPORT_MAX_WIDTH}px)`
    );
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return isMobile;
}
