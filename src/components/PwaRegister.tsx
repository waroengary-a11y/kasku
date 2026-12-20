"use client";

import { useEffect } from "react";

export function PwaRegister() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        // updateViaCache "none": sw.js sendiri tidak boleh diambil
        // dari HTTP cache, supaya SW/bundle lama tidak bertahan.
        .register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
        // Ignore registration failures in unsupported environments
      });
    }
  }, []);

  return null;
}
