"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Bell, MapPin, MessageCircle, Navigation, QrCode, Send, Sparkles, Trash2, Upload } from "lucide-react";

interface CompanyInfo {
  name: string;
  npwp: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  lockDate: string | null;
  numberSequences: Array<{ docType: string; prefix: string; nextNumber: number }>;
  taxes: Array<{ id: string; name: string; rate: number; type: string }>;
  paymentTerms: Array<{ id: string; name: string; days: number }>;
  accountMappings: Array<{ mappingKey: string; account: { code: string; name: string } }>;
}

interface UserInfo {
  name: string;
  email: string;
}

// Kartu pengaturan self order (QRIS/lokasi/Fonnte/FCM) lazy: data
// kartu baru di-fetch saat kartunya mendekati viewport, bukan 4 fetch
// sekaligus saat halaman Pengaturan dibuka (hemat request Worker).
function useCardVisible() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, visible };
}

// Kartu upload QRIS untuk halaman self order (owner).
// API: POST/DELETE /api/self-order/qris-image (multipart field "file"),
// GET publik gambarnya (404 bila belum ada -> pratinjau disembunyikan).
function SelfOrderQrisCard() {
  const { ref: cardRef, visible: cardVisible } = useCardVisible();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  async function loadPreview(forceFresh = false) {
    setLoadingPreview(true);
    try {
      // Muat biasa memakai cache HTTP/edge sesuai Cache-Control server
      // (public, max-age=60); cache-bust ?t= + no-store hanya sesudah
      // upload/hapus supaya pratinjau langsung gambar terbaru.
      const res = forceFresh
        ? await fetch(`/api/self-order/qris-image?t=${Date.now()}`, {
            cache: "no-store",
          })
        : await fetch("/api/self-order/qris-image");
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      if (!res.ok) {
        setPreviewUrl(null);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      setPreviewUrl(url);
    } catch {
      setPreviewUrl(null);
    } finally {
      setLoadingPreview(false);
    }
  }

  useEffect(() => {
    if (!cardVisible) return;
    void loadPreview();
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardVisible]);

  async function handleUpload(file: File) {
    setBusy(true);
    setError("");
    setSaved("");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/self-order/qris-image", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Gagal mengunggah gambar QRIS.");
        return;
      }
      setSaved("Gambar QRIS berhasil disimpan.");
      await loadPreview(true);
    } catch {
      setError("Terjadi kesalahan jaringan.");
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleDelete() {
    if (!window.confirm("Hapus gambar QRIS self order?")) return;
    setBusy(true);
    setError("");
    setSaved("");
    try {
      const res = await fetch("/api/self-order/qris-image", {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Gagal menghapus gambar QRIS.");
        return;
      }
      setSaved("Gambar QRIS berhasil dihapus.");
      await loadPreview(true);
    } catch {
      setError("Terjadi kesalahan jaringan.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={cardRef} className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
      <div>
        <h2 className="flex items-center gap-2 font-semibold text-slate-900">
          <QrCode className="w-4 h-4 text-violet-600" />
          QRIS Self Order
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Gambar QRIS ini tampil di halaman self order saat pelanggan memilih
          bayar QRIS. Unggah QRIS statis toko (PNG/JPG).
        </p>
      </div>
      {saved && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
          {saved}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}
      {loadingPreview ? (
        <div className="h-44 animate-pulse rounded-xl bg-slate-100" />
      ) : previewUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={previewUrl}
          alt="QRIS Self Order"
          className="mx-auto max-h-64 w-auto rounded-xl border border-slate-200 object-contain"
        />
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
          Belum ada gambar QRIS. Pelanggan self order belum bisa melihat QRIS
          sampai gambar diunggah.
        </div>
      )}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleUpload(file);
        }}
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-medium hover:bg-violet-700 disabled:opacity-60"
        >
          <Upload className="w-4 h-4" />
          {busy
            ? "Memproses..."
            : previewUrl
              ? "Ganti Gambar QRIS"
              : "Unggah Gambar QRIS"}
        </button>
        {previewUrl && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDelete()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-rose-200 text-sm font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-60"
          >
            <Trash2 className="w-4 h-4" />
            Hapus
          </button>
        )}
      </div>
    </div>
  );
}

// Kartu lokasi self order (owner): alamat tampil + link Google Maps
// untuk tombol Petunjuk Arah pelanggan (header menu, layar sukses,
// placeholder {maps} WhatsApp). Kosong = fallback otomatis: alamat
// profil perusahaan + pencarian Google Maps nama resto & alamat.
// API: GET/PUT /api/self-order/location
function SelfOrderLocationCard() {
  const { ref: cardRef, visible: cardVisible } = useCardVisible();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [displayAddress, setDisplayAddress] = useState("");
  const [mapsUrl, setMapsUrl] = useState("");
  const [companyAddress, setCompanyAddress] = useState<string | null>(null);
  const [resolvedAddress, setResolvedAddress] = useState<string | null>(null);
  const [resolvedMapsUrl, setResolvedMapsUrl] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  function applyData(data: Record<string, unknown>) {
    setDisplayAddress(typeof data.displayAddress === "string" ? data.displayAddress : "");
    setMapsUrl(typeof data.mapsUrl === "string" ? data.mapsUrl : "");
    setCompanyAddress(typeof data.companyAddress === "string" ? data.companyAddress : null);
    setResolvedAddress(typeof data.resolvedAddress === "string" ? data.resolvedAddress : null);
    setResolvedMapsUrl(typeof data.resolvedMapsUrl === "string" ? data.resolvedMapsUrl : "");
  }

  useEffect(() => {
    if (!cardVisible) return;
    void (async () => {
      try {
        const res = await fetch("/api/self-order/location", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (res.ok) applyData(data);
        else setError(data.error || "Gagal memuat pengaturan lokasi.");
      } catch {
        setError("Terjadi kesalahan jaringan.");
      } finally {
        setLoading(false);
      }
    })();
  }, [cardVisible]);

  async function handleSave() {
    setBusy(true); setError(""); setSaved("");
    try {
      const res = await fetch("/api/self-order/location", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayAddress: displayAddress.trim(), mapsUrl: mapsUrl.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || "Gagal menyimpan pengaturan lokasi."); return; }
      applyData(data);
      setSaved("Lokasi self order tersimpan.");
    } catch { setError("Terjadi kesalahan jaringan."); }
    finally { setBusy(false); }
  }

  const inputCls = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500";
  return (
    <div ref={cardRef} className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
      <div>
        <h2 className="flex items-center gap-2 font-semibold text-slate-900">
          <MapPin className="w-4 h-4 text-blue-600" />
          Lokasi Self Order
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Alamat dan tombol Petunjuk Arah yang tampil ke pelanggan self order
          (header menu &amp; layar sukses), juga dipakai placeholder {"{maps}"} di
          WhatsApp pesanan siap.
        </p>
      </div>
      {saved && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">{saved}</div>}
      {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">{error}</div>}
      {loading ? (
        <div className="h-32 animate-pulse rounded-xl bg-slate-100" />
      ) : (
        <>
          <div>
            <label className="text-xs font-semibold text-slate-600">Alamat tampil ke pelanggan</label>
            <textarea
              value={displayAddress}
              onChange={(e) => setDisplayAddress(e.target.value)}
              rows={2}
              placeholder={companyAddress || "Contoh: Jl. Contoh No. 1, Bandung"}
              className={inputCls}
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Kosongkan untuk memakai alamat profil perusahaan
              {companyAddress ? `: ${companyAddress}` : " (saat ini juga kosong)"}.
            </p>
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600">Link Google Maps</label>
            <input
              type="url"
              value={mapsUrl}
              onChange={(e) => setMapsUrl(e.target.value)}
              placeholder="Tempel link dari tombol Bagikan di Google Maps"
              autoComplete="off"
              className={inputCls}
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Kosongkan untuk pencarian otomatis Google Maps dari nama resto +
              alamat. Isi link Bagikan supaya titiknya persis di resto.
            </p>
          </div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 space-y-1">
            <p>
              <span className="font-semibold text-slate-700">Yang tampil sekarang:</span>{" "}
              {resolvedAddress || "(alamat kosong — hanya tombol Petunjuk Arah)"}
            </p>
            {resolvedMapsUrl && (
              <a
                href={resolvedMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-blue-700 underline underline-offset-2"
              >
                <Navigation className="w-3.5 h-3.5" /> Tes buka Petunjuk Arah
              </a>
            )}
          </div>
          <button type="button" disabled={busy} onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60">
            {busy ? "Memproses..." : "Simpan Lokasi"}
          </button>
        </>
      )}
    </div>
  );
}

// Kartu WhatsApp Fonnte (owner): token tersimpan server-side, tidak
// pernah ditampilkan utuh (hanya 4 karakter terakhir).
// API: GET/PUT/POST /api/self-order/fonnte
function FonnteWhatsAppCard() {
  const { ref: cardRef, visible: cardVisible } = useCardVisible();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [hasToken, setHasToken] = useState(false);
  const [tokenLast4, setTokenLast4] = useState("");
  const [token, setToken] = useState("");
  const [templates, setTemplates] = useState({
    terkirim: "",
    diterima: "",
    ditolak: "",
    siap: "",
    lunasDiserahkan: "",
  });
  const [testPhone, setTestPhone] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  useEffect(() => {
    if (!cardVisible) return;
    void (async () => {
      try {
        const res = await fetch("/api/self-order/fonnte", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          setEnabled(data.enabled === true);
          setHasToken(data.hasToken === true);
          setTokenLast4(data.tokenLast4 || "");
          setTemplates({
            terkirim: data.templates?.terkirim || "",
            diterima: data.templates?.diterima || data.template || "",
            ditolak: data.templates?.ditolak || "",
            siap: data.templates?.siap || "",
            lunasDiserahkan: data.templates?.lunasDiserahkan || "",
          });
        }
      } catch {
        // abaikan, kartu tetap bisa diisi manual
      } finally {
        setLoading(false);
      }
    })();
  }, [cardVisible]);

  async function handleSave() {
    setBusy(true); setError(""); setSaved("");
    try {
      const res = await fetch("/api/self-order/fonnte", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.trim() || undefined, enabled, templates }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || "Gagal menyimpan pengaturan Fonnte."); return; }
      setHasToken(data.hasToken === true);
      setTokenLast4(data.tokenLast4 || "");
      if (data.templates) setTemplates(data.templates);
      setToken("");
      setSaved("Pengaturan WhatsApp Fonnte tersimpan.");
    } catch { setError("Terjadi kesalahan jaringan."); }
    finally { setBusy(false); }
  }

  async function handleTest() {
    setBusy(true); setError(""); setSaved("");
    try {
      const res = await fetch("/api/self-order/fonnte", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: testPhone.trim(), token: token.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || "Gagal mengirim tes WhatsApp."); return; }
      setSaved("Tes WhatsApp terkirim. Cek HP tujuan.");
    } catch { setError("Terjadi kesalahan jaringan."); }
    finally { setBusy(false); }
  }

  const inputCls = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500";
  return (
    <div ref={cardRef} className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
      <div>
        <h2 className="flex items-center gap-2 font-semibold text-slate-900">
          <MessageCircle className="w-4 h-4 text-emerald-600" />
          WhatsApp Fonnte
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Setiap tahap pesanan self order (diterima, ditolak, siap, lunas &amp;
          diserahkan), pelanggan otomatis menerima WhatsApp lewat Fonnte.
          Ambil token di dashboard Fonnte, menu Device.
        </p>
      </div>
      {saved && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">{saved}</div>}
      {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">{error}</div>}
      {loading ? (
        <div className="h-32 animate-pulse rounded-xl bg-slate-100" />
      ) : (
        <>
          <label className="flex items-center justify-between gap-3 text-sm font-medium text-slate-700">
            Kirim WhatsApp otomatis
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-5 w-5 accent-emerald-600" />
          </label>
          <div>
            <label className="text-xs font-semibold text-slate-600">Token Fonnte</label>
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)}
              placeholder={hasToken ? `Terhubung (••••${tokenLast4}) — isi untuk mengganti` : "Tempel token Fonnte"}
              autoComplete="off" className={inputCls} />
            {hasToken && <p className="mt-1 text-[11px] text-emerald-600">Token tersimpan (••••{tokenLast4}). Kosongkan bila tidak diganti.</p>}
          </div>
          {(
            [
              ["terkirim", "Template: Pesanan Terkirim (tunggu konfirmasi resto)"],
              ["diterima", "Template: Pesanan Diterima (mohon menunggu)"],
              ["ditolak", "Template: Pesanan Ditolak"],
              ["siap", "Template: Pesanan Siap (silakan ambil di kasir)"],
              ["lunasDiserahkan", "Template: Lunas & Diserahkan (cek kembali pesanan)"],
            ] as const
          ).map(([stage, label]) => (
            <div key={stage}>
              <label className="text-xs font-semibold text-slate-600">{label}</label>
              <textarea
                value={templates[stage]}
                onChange={(e) =>
                  setTemplates((prev) => ({ ...prev, [stage]: e.target.value }))
                }
                rows={6}
                className={inputCls}
              />
            </div>
          ))}
          <p className="text-[11px] text-slate-500">
            Placeholder: {"{nama}"} {"{antrian}"} {"{total}"} {"{metode}"} {"{items}"}{" "}
            {"{alasan}"} (alasan penolakan; barisnya hilang bila kosong){" "}
            {"{maps}"} (link Google Maps resto dari kartu Lokasi Self Order;
            template bawaan Pesanan Siap sudah memakainya){" "}
            {"{catatan}"} (catatan global pelanggan untuk resto; barisnya
            hilang bila kosong; template bawaan Diterima + Pesanan Siap
            sudah memakainya){" "}
            {"{tracking}"} (link halaman tracking pesanan pelanggan;
            template bawaan semua tahap sudah memakainya).
            Kosongkan template untuk kembali ke bawaan.
          </p>
          <button type="button" disabled={busy} onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-60">
            {busy ? "Memproses..." : "Simpan Pengaturan"}
          </button>
          <div className="border-t border-slate-100 pt-4">
            <label className="text-xs font-semibold text-slate-600">Tes kirim ke nomor</label>
            <div className="mt-1 flex gap-2">
              <input type="tel" value={testPhone} onChange={(e) => setTestPhone(e.target.value)}
                placeholder="081234567890" className={inputCls} />
              <button type="button" disabled={busy || !testPhone.trim()} onClick={() => void handleTest()}
                className="inline-flex shrink-0 items-center gap-1.5 px-4 py-2 rounded-lg border border-emerald-300 text-sm font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-60">
                <Send className="w-4 h-4" /> Tes Kirim
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// Kartu Push Notification FCM langsung (owner): service account key
// Firebase tersimpan server-side, tidak pernah ditampilkan utuh
// (hanya status terhubung + project id).
// API: GET/PUT/POST /api/self-order/fcm
function FcmPushCard() {
  const { ref: cardRef, visible: cardVisible } = useCardVisible();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [hasKey, setHasKey] = useState(false);
  const [projectId, setProjectId] = useState("");
  const [deviceCount, setDeviceCount] = useState<number | null>(null);
  const [keyJson, setKeyJson] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  useEffect(() => {
    if (!cardVisible) return;
    void (async () => {
      try {
        const res = await fetch("/api/self-order/fcm", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          setEnabled(data.enabled === true);
          setHasKey(data.hasKey === true);
          setProjectId(data.projectId || "");
          setDeviceCount(typeof data.deviceCount === "number" ? data.deviceCount : null);
        }
      } catch {
        // abaikan, kartu tetap bisa diisi manual
      } finally {
        setLoading(false);
      }
    })();
  }, [cardVisible]);

  async function handleSave() {
    setBusy(true); setError(""); setSaved("");
    try {
      const res = await fetch("/api/self-order/fcm", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceAccountJson: keyJson.trim() || undefined,
          enabled,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || "Gagal menyimpan pengaturan FCM."); return; }
      setHasKey(data.hasKey === true);
      setProjectId(data.projectId || "");
      setKeyJson("");
      setSaved("Pengaturan Push Notification FCM tersimpan.");
    } catch { setError("Terjadi kesalahan jaringan."); }
    finally { setBusy(false); }
  }

  async function handleTest() {
    setBusy(true); setError(""); setSaved("");
    try {
      const res = await fetch("/api/self-order/fcm", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || `Gagal mengirim tes push notification (server menjawab HTTP ${res.status} tanpa sebab). Coba refresh halaman lalu tes lagi.`); return; }
      setSaved(`Tes push terkirim ke ${data.sent ?? 1} perangkat kamu. Cek HP-nya.`);
    } catch { setError("Jaringan ke server KASKU gagal saat tes kirim. Periksa koneksi lalu coba lagi."); }
    finally { setBusy(false); }
  }

  const inputCls = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500";
  return (
    <div ref={cardRef} className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
      <div>
        <h2 className="flex items-center gap-2 font-semibold text-slate-900">
          <Bell className="w-4 h-4 text-blue-600" />
          Push Notification FCM
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Pesanan self order baru langsung memunculkan notifikasi di HP
          kasir/owner lewat Firebase (FCM), walau aplikasi tertutup.
          Tempel isi file service account key dari Firebase Console
          &gt; Project settings &gt; Service accounts &gt; Generate new
          private key. Key tersimpan di server dan tidak ditampilkan lagi.
        </p>
      </div>
      {saved && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">{saved}</div>}
      {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">{error}</div>}
      {loading ? (
        <div className="h-32 animate-pulse rounded-xl bg-slate-100" />
      ) : (
        <>
          <label className="flex items-center justify-between gap-3 text-sm font-medium text-slate-700">
            Kirim push notification otomatis
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-5 w-5 accent-blue-600" />
          </label>
          <div>
            <label className="text-xs font-semibold text-slate-600">Service account key (JSON)</label>
            <textarea
              value={keyJson}
              onChange={(e) => setKeyJson(e.target.value)}
              rows={4}
              autoComplete="off"
              spellCheck={false}
              placeholder={hasKey ? `Terhubung (project ${projectId}) — tempel JSON baru untuk mengganti` : "Tempel isi file JSON service account key di sini"}
              className={`${inputCls} font-mono text-xs`}
            />
            {hasKey && <p className="mt-1 text-[11px] text-emerald-600">Key tersimpan untuk project {projectId}. Kosongkan bila tidak diganti.</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60">
              {busy ? "Memproses..." : "Simpan Pengaturan"}
            </button>
            <button type="button" disabled={busy || !hasKey} onClick={() => void handleTest()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-blue-300 text-sm font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-60">
              <Send className="w-4 h-4" /> Tes Kirim ke HP Saya
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            Tes kirim menuju perangkat yang login sebagai owner di APK
            KASKU Kasir dan sudah mengizinkan notifikasi.
            {deviceCount !== null && (deviceCount > 0
              ? ` Saat ini ${deviceCount} perangkat kamu terdaftar.`
              : " Saat ini belum ada perangkat kamu terdaftar — install APK terbaru, login owner, izinkan notifikasi.")}
          </p>
        </>
      )}
    </div>
  );
}

export function SettingsClient({
  company,
  user,
  isOwner,
}: {
  company: CompanyInfo;
  user: UserInfo;
  isOwner: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState(company.name);
  const [npwp, setNpwp] = useState(company.npwp || "");
  const [phone, setPhone] = useState(company.phone || "");
  const [email, setEmail] = useState(company.email || "");
  const [address, setAddress] = useState(company.address || "");
  const [lockDate, setLockDate] = useState(
    company.lockDate ? company.lockDate.slice(0, 10) : ""
  );
  const [saved, setSaved] = useState(false);

  const [userName, setUserName] = useState(user.name);
  const [userEmail, setUserEmail] = useState(user.email);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingAccount, setSavingAccount] = useState(false);
  const [accountSaved, setAccountSaved] = useState(false);
  const [accountError, setAccountError] = useState("");

  const [resetConfirmation, setResetConfirmation] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState("");
  const [resetDone, setResetDone] = useState("");

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaved(false);
    const res = await fetch("/api/company", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        npwp,
        phone,
        email,
        address,
        lockDate: lockDate || null,
      }),
    });
    if (res.ok) {
      setSaved(true);
      router.refresh();
    }
  }

  async function handleSaveAccount(e: React.FormEvent) {
    e.preventDefault();
    setAccountSaved(false);
    setAccountError("");

    if (newPassword && newPassword.length < 6) {
      setAccountError("Password baru minimal 6 karakter.");
      return;
    }
    if (newPassword && newPassword !== confirmPassword) {
      setAccountError("Konfirmasi password baru tidak cocok.");
      return;
    }

    setSavingAccount(true);
    try {
      const res = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: userName,
          email: userEmail,
          currentPassword,
          newPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAccountError(data.error || "Gagal memperbarui akun.");
        return;
      }
      setAccountSaved(true);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      router.refresh();
    } catch {
      setAccountError("Terjadi kesalahan jaringan.");
    } finally {
      setSavingAccount(false);
    }
  }

  async function handleResetTransactions(e: React.FormEvent) {
    e.preventDefault();
    setResetError("");
    setResetDone("");

    if (
      !window.confirm(
        "Seluruh data penjualan, pembelian, dan biaya akan dihapus permanen dan stok dinolkan. Lanjutkan?"
      )
    ) {
      return;
    }

    setResetting(true);
    try {
      const res = await fetch("/api/company/reset-transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmation: resetConfirmation,
          password: resetPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setResetError(data.error || "Gagal mereset data transaksi.");
        return;
      }
      const d = data.deleted || {};
      setResetDone(
        `Data transaksi berhasil direset: ${d.salesInvoices ?? 0} faktur penjualan, ` +
          `${d.posTransactions ?? 0} transaksi POS, ${d.purchaseInvoices ?? 0} faktur pembelian, ` +
          `${d.expenses ?? 0} biaya, dan ${d.payments ?? 0} pembayaran dihapus. Stok sudah dinolkan.`
      );
      setResetConfirmation("");
      setResetPassword("");
      router.refresh();
    } catch {
      setResetError("Terjadi kesalahan jaringan.");
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Pengaturan</h1>
          <p className="text-sm text-slate-500">
            Profil perusahaan, akun login (email & password), tanggal penguncian periode, pajak, dan penomoran otomatis.
          </p>
        </div>
        <Link prefetch={false}
          href="/pengaturan/promo"
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white font-semibold text-xs shadow-md shadow-orange-500/20 active:scale-95 transition"
        >
          <Sparkles className="w-4 h-4" />
          <span>Pengaturan Promo &amp; Komisi Aplikasi</span>
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-6">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-xl border border-slate-200 p-6 space-y-4"
          >
            <h2 className="font-semibold text-slate-900">Profil & Penguncian Periode</h2>
          {saved && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
              Pengaturan perusahaan berhasil disimpan.
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nama Perusahaan
            </label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">NPWP</label>
              <input
                value={npwp}
                onChange={(e) => setNpwp(e.target.value)}
                placeholder="00.000.000.0-000.000"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Telepon</label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Alamat</label>
            <textarea
              rows={2}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Tanggal Penguncian (Lock Date)
            </label>
            <input
              type="date"
              value={lockDate}
              onChange={(e) => setLockDate(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
            <p className="text-[11px] text-slate-400 mt-1">
              Transaksi pada atau sebelum tanggal ini tidak dapat diposting.
            </p>
          </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
            >
              Simpan Pengaturan
            </button>
          </form>

          <form
            id="akun"
            onSubmit={handleSaveAccount}
            className="bg-white rounded-xl border border-slate-200 p-6 space-y-4"
          >
            <div>
              <h2 className="font-semibold text-slate-900">Akun Saya (Email & Password)</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Ubah nama pengguna, email login, atau password akun Anda.
              </p>
            </div>
            {accountSaved && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
                Profil akun berhasil diperbarui.
              </div>
            )}
            {accountError && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {accountError}
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nama Pengguna
              </label>
              <input
                required
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Email Login
              </label>
              <input
                type="email"
                required
                value={userEmail}
                onChange={(e) => setUserEmail(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div className="pt-2 border-t border-slate-100 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Password Saat Ini
                </label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Wajib diisi jika mengubah email atau password"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Password Baru
                  </label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Kosongkan jika tidak diubah"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Konfirmasi Password Baru
                  </label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ulangi password baru"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
              </div>
            </div>
            <button
              type="submit"
              disabled={savingAccount}
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60"
            >
              {savingAccount ? "Menyimpan..." : "Simpan Perubahan Akun"}
            </button>
          </form>
        </div>

        <div className="space-y-6">
          {isOwner && <SelfOrderQrisCard />}
          {isOwner && <SelfOrderLocationCard />}
          {isOwner && <FonnteWhatsAppCard />}
          {isOwner && <FcmPushCard />}

          <div className="bg-white rounded-xl border border-slate-200 p-6">
            <h2 className="font-semibold text-slate-900 mb-3">Penomoran Otomatis</h2>
            <div className="grid grid-cols-3 gap-2 text-xs">
              {company.numberSequences.map((s) => (
                <div
                  key={s.docType}
                  className="p-2.5 rounded-lg bg-slate-50 border border-slate-200"
                >
                  <div className="font-semibold text-slate-700">{s.docType}</div>
                  <div className="font-mono text-slate-500">
                    {s.prefix}
                    {String(s.nextNumber).padStart(4, "0")}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-6">
            <h2 className="font-semibold text-slate-900 mb-3">Mapping Akun Default</h2>
            <div className="space-y-2 text-xs">
              {company.accountMappings.map((m) => (
                <div
                  key={m.mappingKey}
                  className="flex items-center justify-between py-1.5 border-b border-slate-100 last:border-0"
                >
                  <span className="font-mono text-slate-500">{m.mappingKey}</span>
                  <span className="font-medium text-slate-800">
                    {m.account.code} — {m.account.name}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-6 grid grid-cols-2 gap-4 text-xs">
            <div>
              <h3 className="font-semibold text-slate-900 mb-2">Termin Pembayaran</h3>
              <ul className="space-y-1 text-slate-600">
                {company.paymentTerms.map((t) => (
                  <li key={t.id}>
                    {t.name} ({t.days} hari)
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 mb-2">Tarif Pajak</h3>
              <ul className="space-y-1 text-slate-600">
                {company.taxes.map((t) => (
                  <li key={t.id}>
                    {t.name} ({t.rate}%)
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>

      {isOwner && (
        <form
          onSubmit={handleResetTransactions}
          autoComplete="off"
          className="bg-rose-50 rounded-xl border border-rose-200 p-6 space-y-4"
        >
          <div>
            <h2 className="font-semibold text-rose-900">Reset Data Transaksi</h2>
            <p className="text-xs text-rose-700 mt-0.5">
              Khusus owner. Menghapus permanen seluruh penjualan (faktur + transaksi
              kasir/POS), pembelian, dan biaya — beserta pembayaran dan jurnal
              terkait — lalu menolkan stok dan mengulang penomoran dokumen dari 1.
              Produk, resep, kontak, akun, gudang, dan karyawan tidak dihapus.
              Tindakan ini tidak bisa dibatalkan.
            </p>
          </div>
          {resetDone && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
              {resetDone}
            </div>
          )}
          {resetError && (
            <div className="p-3 rounded-lg bg-white border border-rose-300 text-xs text-rose-700">
              {resetError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-rose-900 mb-1">
                Ketik RESET untuk konfirmasi
              </label>
              <input
                value={resetConfirmation}
                onChange={(e) => setResetConfirmation(e.target.value)}
                placeholder="RESET"
                name="konfirmasi-hapus-transaksi-x7k2"
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                data-lpignore="true"
                data-1p-ignore="true"
                className="w-full px-3 py-2 border border-rose-300 rounded-lg text-sm bg-white"
              />
              {resetConfirmation.trim() !== "" &&
                resetConfirmation.trim() !== "RESET" && (
                  <p className="mt-1 text-xs text-rose-700">
                    Ketik RESET huruf besar semua
                  </p>
                )}
            </div>
            <div>
              <label className="block text-xs font-medium text-rose-900 mb-1">
                Password Owner
              </label>
              <input
                type="password"
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                placeholder="Password akun owner"
                autoComplete="current-password"
                className="w-full px-3 py-2 border border-rose-300 rounded-lg text-sm bg-white"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={
              resetting || resetConfirmation.trim() !== "RESET" || !resetPassword
            }
            className="px-4 py-2 rounded-lg bg-rose-600 text-white text-sm font-medium hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {resetting ? "Mereset..." : "Reset Seluruh Data Transaksi"}
          </button>
        </form>
      )}
    </div>
  );
}
