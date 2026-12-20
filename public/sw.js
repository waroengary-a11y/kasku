// v2 (2026-12-21): naikkan versi supaya cache lama (bundle/ikon
// versi sebelumnya) dibuang saat activate; skipWaiting +
// clients.claim di bawah membuat SW baru langsung mengambil alih
// tanpa menunggu semua tab ditutup. Halaman HTML/RSC dan /api/
// TIDAK pernah di-cache di sini (network langsung), jadi tidak ada
// bundle/halaman lama yang bertahan dari cache SW.
const CACHE_NAME = "kasku-pwa-v2";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // Cache static Next.js build assets and icons; network-first for pages
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".svg")
  ) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copy));
            }
            return res;
          })
      )
    );
  }
});
