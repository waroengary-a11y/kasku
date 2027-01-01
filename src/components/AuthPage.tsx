"use client";

import { requestPosJson } from "@/lib/pos-request";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Building2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
  TrendingUp,
  User,
} from "lucide-react";

export function AuthPage({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [withDemo, setWithDemo] = useState(false);
  const [remember, setRemember] = useState(true);
  const [forgotHint, setForgotHint] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload =
        mode === "login"
          ? { email, password }
          : { name, email, password, companyName, withDemo };

      const { res, data } = await requestPosJson(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }, 30_000);
      if (!res.ok) {
        setError(data.error || "Terjadi kesalahan.");
        return;
      }
      router.push(mode === "login" && typeof data.nextPath === "string" && data.nextPath !== "/" ? data.nextPath : "/home");
      router.refresh();
    } catch {
      setError("Gagal terhubung ke server. Silakan coba lagi.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-gradient-to-b from-[#2563eb] to-[#1d4ed8] lg:bg-none lg:bg-slate-50">
      {/* Left Brand Showcase Panel */}
      <div className="hidden lg:flex lg:col-span-6 xl:col-span-7 relative overflow-hidden bg-slate-950 text-white p-12 xl:p-16 flex-col justify-between">
        {/* Ambient gradient blobs */}
        <div className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-emerald-500/20 blur-3xl" />
        <div className="pointer-events-none absolute bottom-0 right-0 w-[28rem] h-[28rem] rounded-full bg-teal-500/15 blur-3xl" />
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage:
              "radial-gradient(circle at 1px 1px, white 1px, transparent 0)",
            backgroundSize: "28px 28px",
          }}
        />

        {/* Top Logo */}
        <div className="relative z-10 flex items-center gap-3">
          <img
            src="/icon-192x192.png"
            alt="Logo KASKU"
            className="w-10 h-10 rounded-xl object-contain shadow-md"
          />
          <div>
            <div className="text-lg font-bold tracking-tight text-white">KASKU</div>
            <div className="text-xs text-slate-400">Cloud Accounting Platform</div>
          </div>
        </div>

        {/* Center Hero Content */}
        <div className="relative z-10 max-w-xl space-y-8 my-auto py-12">
          <div className="space-y-4">
            <h1 className="text-4xl xl:text-5xl font-bold tracking-tight leading-[1.15] text-white">
              Kelola keuangan bisnis lebih{" "}
              <span className="bg-gradient-to-r from-emerald-400 to-teal-300 bg-clip-text text-transparent">
                cerdas &amp; real-time.
              </span>
            </h1>
            <p className="text-base text-slate-400 leading-relaxed">
              Catat penjualan, pembelian, biaya operasional, hingga laporan laba rugi dan neraca
              otomatis dalam satu dashboard yang cepat dan akurat.
            </p>
          </div>

          {/* Feature Glass Cards */}
          <div className="grid grid-cols-2 gap-4 pt-2">
            <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-md space-y-2">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
                <TrendingUp className="w-4 h-4" />
              </div>
              <div className="text-sm font-semibold text-white">Laba Rugi Instan</div>
              <div className="text-xs text-slate-400 leading-relaxed">
                Pantau arus kas &amp; profitabilitas bisnis kapan saja.
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-md space-y-2">
              <div className="w-9 h-9 rounded-xl bg-teal-500/15 text-teal-400 flex items-center justify-center">
                <Building2 className="w-4 h-4" />
              </div>
              <div className="text-sm font-semibold text-white">Multi Perusahaan</div>
              <div className="text-xs text-slate-400 leading-relaxed">
                Kelola banyak cabang atau entitas usaha dari satu akun.
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-md space-y-2">
              <div className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-400 flex items-center justify-center">
                <BarChart3 className="w-4 h-4" />
              </div>
              <div className="text-sm font-semibold text-white">Jurnal Otomatis</div>
              <div className="text-xs text-slate-400 leading-relaxed">
                Setiap faktur &amp; pembayaran langsung tercatat rapi.
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-md space-y-2">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div className="text-sm font-semibold text-white">Aman &amp; Terenkripsi</div>
              <div className="text-xs text-slate-400 leading-relaxed">
                Data keuangan tersimpan aman di cloud dengan kontrol penuh.
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Copyright */}
        <div className="relative z-10 flex items-center justify-between text-xs text-slate-500">
          <span>&copy; {new Date().getFullYear()} KASKU. All rights reserved.</span>
          <span>Cloud Accounting Indonesia</span>
        </div>
      </div>

      {/* Right Auth Form Panel */}
      <div className="lg:col-span-6 xl:col-span-5 flex items-center justify-center p-5 sm:p-10 lg:bg-slate-50">
        <div className="w-full max-w-[420px]">
          <div className="lg:hidden mb-6 text-center text-white">
            <div className="text-[32px] font-extrabold leading-tight">Kasir POS</div>
            <div className="text-sm text-blue-100">Ayam Geprek ARY</div>
          </div>
          <div className="bg-white rounded-3xl shadow-xl shadow-blue-950/20 lg:shadow-slate-200/60 lg:border lg:border-slate-200/80 p-6 sm:p-8 lg:p-9">
          <div className="hidden items-center gap-3 mb-8">
            <img
              src="/icon-192x192.png"
              alt="Logo KASKU"
              className="w-10 h-10 rounded-xl object-contain shadow-md"
            />
            <div>
              <div className="text-lg font-bold text-slate-900">KASKU</div>
              <div className="text-xs text-slate-500">Cloud Accounting Platform</div>
            </div>
          </div>

          <div className="mb-7">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              {mode === "login" ? <><span className="lg:hidden">Masuk ke Akun</span><span className="hidden lg:inline">Selamat datang kembali</span></> : "Buat akun baru"}
            </h2>
            <p className="text-sm text-slate-500 mt-1.5">
              {mode === "login" ? (
                <><span className="lg:hidden">Gunakan akun Anda untuk mengakses Kasir POS</span><span className="hidden lg:inline">Masuk untuk mengelola pembukuan perusahaan Anda.</span></>
              ) : "Mulai kelola keuangan bisnis Anda secara modern."}
            </p>
          </div>

          {error && (
            <div className="mb-5 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "register" && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Nama Lengkap
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Nama lengkap Anda"
                      className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50/60 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10 focus:border-emerald-600 transition"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Nama Usaha / Perusahaan
                  </label>
                  <div className="relative">
                    <Building2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      required
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Contoh: PT Maju Bersama"
                      className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50/60 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10 focus:border-emerald-600 transition"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                <span className="lg:hidden">Username</span><span className="hidden lg:inline">Alamat Email</span>
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Masukkan username"
                  className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50/60 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10 focus:border-emerald-600 transition"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan password"
                  className="w-full pl-10 pr-10 py-2.5 bg-slate-50/60 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10 focus:border-emerald-600 transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  tabIndex={-1}
                  aria-label={showPassword ? "Sembunyikan password" : "Lihat password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {mode === "register" && (
              <label className="flex items-center gap-2.5 text-xs text-slate-600 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={withDemo}
                  onChange={(e) => setWithDemo(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>Sertakan data contoh awal untuk eksplorasi</span>
              </label>
            )}

            {mode === "login" && (
              <div className="flex items-center justify-between pt-1 lg:hidden">
                <label className="flex items-center gap-2 text-[13px] text-slate-600 cursor-pointer select-none">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500" />
                  Ingat saya
                </label>
                <button type="button" onClick={() => setForgotHint(true)} className="text-[13px] font-semibold text-[#2563eb]">
                  Lupa password?
                </button>
              </div>
            )}
            {forgotHint && (
              <p className="rounded-xl bg-blue-50 px-3 py-2.5 text-xs font-medium text-blue-700 lg:hidden">
                Hubungi owner atau admin KASKU untuk mereset password kamu.
              </p>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full mt-2 min-h-12 py-2.5 px-4 bg-[#2563eb] hover:bg-blue-700 lg:bg-gradient-to-r lg:from-emerald-600 lg:to-teal-600 lg:hover:from-emerald-500 lg:hover:to-teal-500 text-white font-extrabold lg:font-semibold rounded-xl text-[15px] lg:text-sm shadow-lg shadow-blue-600/20 lg:shadow-emerald-600/20 flex items-center justify-center gap-2 transition-all disabled:opacity-60 cursor-pointer"
            >
              <span>
                {loading
                  ? "Memproses..."
                  : mode === "login"
                  ? "Masuk"
                  : "Buat Akun Perusahaan"}
              </span>
              {!loading && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>
          {mode === "register" && (
            <p className="mt-5 text-center text-sm text-slate-500">
              Sudah punya akun? <Link prefetch={false} href="/login" className="font-semibold text-emerald-700 hover:underline">Masuk</Link>
            </p>
          )}
          </div>
          <div className="lg:hidden mt-6 text-center text-xs text-blue-100">
            <p>&copy; {new Date().getFullYear()} Ayam Geprek ARY</p>
            <p className="mt-0.5">Kasir POS v1.0.0</p>
          </div>
        </div>
      </div>
    </div>
  );
}
