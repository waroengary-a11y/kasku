import type { NextConfig } from "next";

// Build statis Cloudflare Pages (migrasi tahap 1 + 2).
// App terpisah ini berisi halaman publik (/, /login, /daftar,
// /tracking) + kasir, pesanan-masuk, home, memakai ulang komponen
// client yang sama dari ../src/components. Build Worker (root
// next.config.ts, OpenNext) tidak disentuh: API tetap di Worker yang
// sama, halaman memanggil /api/* relatif (same-origin lewat Pages
// Function functions/api/[[path]].ts yang mem-proxy ke Worker).
const nextConfig: NextConfig = {
  output: "export",
  // /login -> out/login/index.html, /tracking -> out/tracking/index.html
  // (shell untuk rewrite /tracking/* di _redirects).
  trailingSlash: true,
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
