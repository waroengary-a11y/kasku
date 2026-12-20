import type { NextConfig } from "next";

// Build statis Cloudflare Pages (Tahap Persiapan + 1 migrasi Pages).
// App terpisah ini HANYA berisi halaman publik (/, /login, /daftar,
// /tracking) yang memakai ulang komponen client yang sama dari
// ../src/components. Build Worker (root next.config.ts, OpenNext)
// tidak disentuh sama sekali: API tetap di Worker yang sama,
// halaman ini memanggil /api/* relatif (same-origin lewat Worker
// route www.geprekary.com/api/* saat domain dipindah).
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
