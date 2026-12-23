import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { PwaRegister } from "@/components/PwaRegister";
import { NavigationProgressBar } from "@/components/NavigationProgressBar";
import { EmployeeNavigationProvider } from "@/components/EmployeeNavigationProvider";
import { BootstrapCacheNotice } from "@/components/BootstrapCacheNotice";
import "./globals.css";

// Layout statis Cloudflare Pages. Metadata/font sama dengan layout
// Worker. EmployeeNavigationProvider dipasang sejak tahap 2 (kasir/
// pesanan/beranda butuh bottom nav + balon yang sama); provider itu
// tidak fetch sesi di halaman publik (/, /login, /daftar, /tracking).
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
        <EmployeeNavigationProvider>
          <NavigationProgressBar />
          <BootstrapCacheNotice />
          <PwaRegister />
          {children}
        </EmployeeNavigationProvider>
      </body>
    </html>
  );
}
