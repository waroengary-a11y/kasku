import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["better-sqlite3", "@prisma/adapter-better-sqlite3"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
      // Query compiler Prisma (runtime cloudflare) adalah modul
      // .wasm biner; tanpa aturan ini Turbopack mencoba
      // mem-parse-nya sebagai source dan build gagal
      // "invalid utf-8" (build Worker gagal sejak tahap 3,
      // 2026-12-21).
      "*.wasm": {
        type: "wasm",
      },
    },
  },
};

export default nextConfig;
