"use client";

import { requestPosJson } from "@/lib/pos-request";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { VoidTransactionButton } from "@/components/VoidTransactionButton";
import { EditPaymentButton } from "@/components/EditPaymentButton";
import { markBootstrapCacheDirty } from "@/lib/pages-bootstrap-cache";
import { ArrowRight, BarChart3, Boxes, Calculator, Calendar, ChevronRight, Clock, Coins, HandCoins, LogOut, QrCode, Receipt, ReceiptText, Settings, UserCheck, Wallet, X } from "lucide-react";

interface PosTxDetail {
  id: string;
  transactionNo: string;
  transDate: string;
  subtotal: number;
  discountTotal: number;
  grandTotal: number;
  channelName: string;
  cashierName: string;
  contactName: string;
  paymentMethod: string;
  cashAccountName?: string | null;
  notes?: string | null;
  invoiceNo?: string | null;
  voided?: boolean;
  canVoid?: boolean;
  reason?: string | null;
  canEditPayment?: boolean;
  editPaymentReason?: string | null;
  items: Array<{ description: string; qty: number; unitPrice?: number; lineTotal?: number }>;
}

export interface CashierDashboardPayload {
  periodLabel: string;
  shift: {
    id: string;
    status: string;
    cashierName: string;
    cashAccountName: string;
    openedAt: string;
    openingCash: number;
    cashSales: number;
    otherCashMovement: number;
  } | null;
  totalBalance: number;
  cashBalance: number;
  qrisBalance: number;
  otherNonCashBalance: number;
  summary: {
    transactionCount: number;
    totalSales: number;
    averageTicket: number;
    tunaiCount: number;
    tunaiTotal: number;
    qrisCount: number;
    qrisTotal: number;
    otherCount: number;
    otherTotal: number;
  };
  recentTransactions: Array<{
    id: string;
    orderNo: string;
    channelId: string;
    paymentMethod: string;
    grandTotal: number;
    createdAt: string;
    invoiceId?: string | null;
    shiftId?: string | null;
    cashierId?: string | null;
  }>;
}

function formatRp(amount: number) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(Math.round(amount));
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function CashierDashboardClient({
  data,
  userName,
}: {
  data: CashierDashboardPayload;
  userName: string;
}) {
  const { shift, summary, recentTransactions } = data;
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [detail, setDetail] = useState<PosTxDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  async function openDetail(txId: string) {
    setDetail(null);
    setDetailError("");
    setDetailLoading(true);
    try {
      const { res, data } = await requestPosJson("/api/pos/history");
      if (!res.ok) throw new Error(data.error || "Gagal memuat detail transaksi.");
      const found = (data.transactions as PosTxDetail[] | undefined)?.find((t) => t.id === txId);
      if (!found) throw new Error("Transaksi tidak ditemukan di riwayat terbaru.");
      setDetail(found);
    } catch (e) {
      setDetailError(e instanceof Error ? e.message : "Gagal memuat detail transaksi.");
    } finally {
      setDetailLoading(false);
    }
  }
  const [loggingOut, setLoggingOut] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const outside = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", esc); };
  }, [menuOpen]);
  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const res = await fetch("/api/auth/session", { method: "POST" });
      if (res.status === 409) {
        try { sessionStorage.setItem("kasku_close_shift_before_logout", "1"); } catch { /* abaikan */ }
        setMenuOpen(false); router.push("/kasir"); return;
      }
      if (!res.ok) return;
      setMenuOpen(false); router.replace("/login"); router.refresh();
    } finally { setLoggingOut(false); }
  }
  const summaryDate = shift ? shift.openedAt : new Date().toISOString();

  return (
    <div className="mx-auto max-w-4xl lg:space-y-4">
      {/* Hero gradien biru seperti APK: nama kasir + status shift. */}
      <section className="flex items-center gap-3 bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] px-4 pb-8 pt-2 text-white lg:rounded-2xl lg:px-5 lg:py-4">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[28px] font-extrabold leading-tight">{userName}</h1>
          <p className="mt-1 text-[13px] text-blue-100">
            {shift ? `Shift dibuka • ${formatDateTime(shift.openedAt)}` : "Belum ada shift aktif"}
          </p>
        </div>
        {!shift && (
          <span className="shrink-0 rounded-full border border-[#fde68a] bg-[#fffbeb] px-2.5 py-0.5 text-xs font-bold text-[#92400e]">
            Belum Ada Shift Aktif
          </span>
        )}
        <div ref={menuRef} className="relative shrink-0">
          <button type="button" aria-label="Menu akun" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)} className="relative flex h-10 w-10 items-center justify-center rounded-full border border-white/40 bg-white/25 text-base font-extrabold active:scale-95">
            {(userName || "?").slice(0, 1).toUpperCase()}
            {shift && <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white bg-[#22c55e]" />}
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-full z-50 mt-2 w-62 min-w-60 rounded-2xl border border-slate-200 bg-white p-2 text-slate-800 shadow-xl">
              {[{ label: "Kehadiran", href: "/kehadiran", Icon: UserCheck }, { label: "Pengaturan", href: "/pengaturan", Icon: Settings }].map(({ label, href, Icon }) => (
                <Link prefetch={false} key={href} href={href} onClick={() => setMenuOpen(false)} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50">
                  <Icon size={16} className="shrink-0" /><span className="flex-1">{label}</span>
                </Link>
              ))}
              <button type="button" disabled={loggingOut} onClick={() => void handleLogout()} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50">
                <LogOut size={16} className="shrink-0" /><span className="flex-1">{loggingOut ? "Memproses…" : "Keluar"}</span>
              </button>
            </div>
          )}
        </div>
      </section>

      <div className="space-y-3 px-3 pt-3 lg:px-0 lg:pt-0">
        {!shift && (
          <div className="rounded-2xl bg-white p-4"><Link prefetch={false} href="/kasir" className="flex items-center justify-center gap-2 rounded-xl bg-[#2563eb] px-4 py-3.5 text-[15px] font-extrabold text-white active:scale-[0.99]">
            <Receipt size={18} />
            Buka Shift &amp; Kasir
            <ArrowRight size={18} />
          </Link></div>
        )}

        {/* Total Penerimaan Shift/Hari Ini, pecah Tunai | QRIS. */}
        <section className="rounded-2xl border border-blue-300/50 bg-[#1d4ed8] p-4 text-white">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm text-blue-100">{shift ? "Total Penerimaan Shift" : "Total Penerimaan Hari Ini"}</p>
              <p className="mt-1 text-[32px] font-extrabold leading-tight">{formatRp(summary.totalSales)}</p>
            </div>
            <Calculator size={52} className="shrink-0 text-blue-200" />
          </div>
          <div className="my-3 border-t border-white/25" />
          <div className="grid grid-cols-2">
            <div className="flex items-center gap-2.5">
              <Wallet size={20} className="shrink-0" />
              <div>
                <p className="text-[13px] text-blue-100">Tunai</p>
                <p className="mt-0.5 text-base font-extrabold">{formatRp(summary.tunaiTotal)}</p>
              </div>
            </div>
            <div className="ml-3 flex items-center gap-2.5 border-l border-white/25 pl-3">
              <QrCode size={20} />
              <div>
                <p className="text-[13px] text-blue-100">QRIS</p>
                <p className="mt-0.5 text-base font-extrabold">{formatRp(summary.qrisTotal)}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Ringkasan Shift: 3 kartu mini + pill tanggal. */}
        <section className="rounded-2xl bg-white p-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="flex items-center gap-2 text-[15px] font-extrabold text-slate-900">
              <BarChart3 size={18} className="text-[#2563eb]" /> Ringkasan Shift
            </h2>
            <span className="flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">
              <Calendar size={12} />
              {new Date(summaryDate).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" })}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="flex items-center gap-1.5 rounded-xl bg-[#dbeafe] p-2.5">
              <ReceiptText size={18} className="shrink-0 text-[#2563eb]" />
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500">Transaksi</p>
                <p className="truncate text-sm font-extrabold text-slate-900">{summary.transactionCount}</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 rounded-xl bg-[#ede9fe] p-2.5">
              <Coins size={18} className="shrink-0 text-[#7c3aed]" />
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500">Rata-rata</p>
                <p className="truncate text-sm font-extrabold text-slate-900">{formatRp(summary.averageTicket)}</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 rounded-xl bg-[#ffedd5] p-2.5">
              <Wallet size={18} className="shrink-0 text-[#ea580c]" />
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500">Modal Awal</p>
                <p className="truncate text-sm font-extrabold text-slate-900">{formatRp(shift?.openingCash ?? 0)}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Transaksi Terakhir */}
        <section className="rounded-2xl bg-white p-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="flex items-center gap-2 text-[15px] font-extrabold text-slate-900">
              <Clock size={18} className="text-[#2563eb]" /> Transaksi Terakhir
            </h2>
            <Link prefetch={false} href="/penjualan" className="text-[13px] font-extrabold text-[#2563eb]">Lihat Semua →</Link>
          </div>
          {recentTransactions.length === 0 ? (
            <div className="space-y-3 py-8 text-center">
              <p className="text-sm text-slate-500">Belum ada transaksi pada periode ini.</p>
              <Link prefetch={false} href="/kasir" className="inline-block text-[13px] font-extrabold text-[#2563eb]">
                Mulai transaksi di Kasir POS →
              </Link>
            </div>
          ) : (
            <ul>
              {recentTransactions.map((tx) => (
                <li key={tx.id} role="button" tabIndex={0} aria-label={`Lihat detail transaksi ${tx.orderNo}`} onClick={() => void openDetail(tx.id)} onKeyDown={(e) => { if (e.key === "Enter") void openDetail(tx.id); }} className="flex cursor-pointer items-center gap-3 border-t border-slate-100 py-3 active:bg-slate-50">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#dbeafe] text-[#2563eb]">
                    {tx.paymentMethod === "QRIS" ? <QrCode size={20} /> : tx.paymentMethod === "Tunai" ? <Wallet size={20} /> : <Receipt size={20} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-extrabold text-slate-900">{tx.orderNo}</p>
                    <p className="mt-0.5 text-xs text-slate-500">Pembayaran {tx.paymentMethod}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-xs text-slate-500">{formatTime(tx.createdAt)}</p>
                    <p className="text-sm font-extrabold text-slate-900">{formatRp(tx.grandTotal)}</p>
                  </div>
                  <ChevronRight size={20} className="shrink-0 text-slate-400" />
                </li>
              ))}
            </ul>
          )}
        </section>

        <Link prefetch={false} href="/inventori" className="block rounded-2xl bg-white p-4 active:scale-[0.99]">
          <span className="flex items-center justify-between border-b border-slate-100 pb-3">
            <span className="flex items-center gap-2 text-[15px] font-extrabold text-slate-900">
              <Boxes size={18} className="text-[#2563eb]" /> Inventori
            </span>
            <ChevronRight size={20} className="text-slate-400" />
          </span>
          <span className="mt-2.5 block text-xs text-slate-500">Stok &amp; pergerakan barang</span>
        </Link>

        <Link prefetch={false} href="/kas-bank" className="block rounded-2xl bg-white p-4 active:scale-[0.99]">
          <span className="flex items-center justify-between border-b border-slate-100 pb-3">
            <span className="flex items-center gap-2 text-[15px] font-extrabold text-slate-900">
              <HandCoins size={18} className="text-[#2563eb]" /> Setor ke Owner
            </span>
            <ChevronRight size={20} className="text-slate-400" />
          </span>
          <span className="mt-2.5 block text-xs text-slate-500">Setor uang kas ke Kas Tunai Owner</span>
        </Link>
      </div>

      {(detailLoading || detail || detailError) && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/50 sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) { setDetail(null); setDetailError(""); } }}>
          <section role="dialog" aria-modal="true" aria-label="Detail transaksi" className="max-h-[88vh] w-full overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:max-w-lg sm:rounded-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900">Detail Transaksi {detail?.transactionNo ?? ""}</h2>
                {detail && <p className="mt-1 text-xs text-slate-500">{new Date(detail.transDate).toLocaleString("id-ID")} · Kasir {detail.cashierName}</p>}
              </div>
              <button type="button" aria-label="Tutup" onClick={() => { setDetail(null); setDetailError(""); }} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={19} /></button>
            </div>
            {detailLoading && <p className="py-8 text-center text-sm text-slate-500">Memuat detail…</p>}
            {detailError && <p className="py-8 text-center text-sm font-semibold text-rose-600">{detailError}</p>}
            {detail && (
              <div className="mt-4 space-y-3 text-sm">
                <div className="flex justify-between"><span className="text-slate-500">Channel</span><strong>{detail.channelName}</strong></div>
                <div className="flex justify-between"><span className="text-slate-500">Pelanggan</span><strong>{detail.contactName}</strong></div>
                <div className="flex justify-between"><span className="text-slate-500">Pembayaran</span><strong>{detail.paymentMethod}{detail.cashAccountName ? ` · ${detail.cashAccountName}` : ""}</strong></div>
                {detail.invoiceNo && <div className="flex justify-between"><span className="text-slate-500">Invoice</span><strong>{detail.invoiceNo}</strong></div>}
                <div className="border-t border-slate-100 pt-3">
                  {detail.items.map((item, i) => (
                    <div key={i} className="flex justify-between gap-3 py-1">
                      <span>{item.qty}× {item.description}</span>
                      {typeof item.lineTotal === "number" && <strong>{formatRp(item.lineTotal)}</strong>}
                    </div>
                  ))}
                </div>
                {detail.discountTotal > 0 && <div className="flex justify-between"><span className="text-slate-500">Diskon</span><strong>-{formatRp(detail.discountTotal)}</strong></div>}
                <div className="flex justify-between border-t border-slate-100 pt-3 text-base"><span className="font-bold">Total</span><strong className={detail.voided ? "text-rose-700 line-through" : ""}>{formatRp(detail.grandTotal)}</strong></div>
                {detail.notes && <p className="text-xs italic text-slate-500">Catatan: {detail.notes}</p>}
                {detail.voided ? (
                  <p className="rounded-xl bg-rose-50 px-3 py-2 text-center font-extrabold text-rose-700">Transaksi sudah dibatalkan</p>
                ) : (
                  <>
                    {detail.canEditPayment === false && detail.editPaymentReason && (
                      <p className="rounded-xl bg-slate-50 px-3 py-2 text-center text-xs font-semibold text-slate-500">{detail.editPaymentReason}</p>
                    )}
                    {detail.canVoid === false && detail.reason && detail.reason !== detail.editPaymentReason && (
                      <p className="rounded-xl bg-slate-50 px-3 py-2 text-center text-xs font-semibold text-slate-500">{detail.reason}</p>
                    )}
                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    {detail.canEditPayment !== false && (
                      <EditPaymentButton
                        transactionId={detail.id}
                        transactionNo={detail.transactionNo}
                        grandTotal={detail.grandTotal}
                        onDone={() => {
                          markBootstrapCacheDirty();
                          setDetail(null);
                          router.refresh();
                          window.location.reload();
                        }}
                      />
                    )}
                    {detail.canVoid !== false && (
                    <VoidTransactionButton
                      transactionId={detail.id}
                      transactionNo={detail.transactionNo}
                      grandTotal={detail.grandTotal}
                      onDone={() => {
                        markBootstrapCacheDirty();
                        setDetail(null);
                        router.refresh();
                        window.location.reload();
                      }}
                    />
                    )}
                  </div>
                  </>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
