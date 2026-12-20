import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { PwaRegister } from "@/components/PwaRegister";
import { NavigationProgressBar } from "@/components/NavigationProgressBar";
import "./globals.css";

// Layout halaman publik statis (Cloudflare Pages). Metadata/font sama
// dengan layout Worker. EmployeeNavigationProvider SENGAJA tidak
// dipasang di sini: provider itu fetch /api/auth/session di halaman
// publik (request Worker per pengunjung, justru yang mau dihemat)
// dan bottom nav karyawan hanya untuk halaman app (tahap berikutnya).
const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "KASKU — Aplikasi Akuntansi Online UMKM Indonesia",
  description: "Pembukuan otomatis, COA, Jurnal Umum, Kontak, dan Laporan Keuangan UMKM Indonesia.",
  applicationName: "KASKU",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "KASKU",
  },
  icons: {
    icon: [
      { url: "/icon-192x192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512x512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#2563eb",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="id"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-slate-50 text-slate-900">
        <NavigationProgressBar />
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
