"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Ban,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  History,
  Link2,
  Mail,
  MessageCircle,
  MoreVertical,
  Pencil,
  PenLine,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import type { DocumentMeta } from "@/lib/document-meta-core";
import { markBootstrapCacheDirty } from "@/lib/pages-bootstrap-cache";
import { pantauHeadline, type PantauData } from "@/lib/document-detail-core";

// Header detail Tagihan Penjualan/Pembelian/Biaya pola Kledo:
// Kembali oranye, Bagikan (Email/WhatsApp/Salin link), overflow
// Jurnal/Audit/Duplikat/Void, log Pantau, dan tampilan meta dokumen
// (Email/Gudang/Salesperson/Attachment/Tag Peritem).

export type DetailSlug = "penjualan" | "pembelian" | "biaya";

const money = (v: number) =>
  new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(v || 0);

interface JournalData {
  docNo: string;
  createdAt: string;
  journals: Array<{
    id: string;
    entryNo: string;
    transDate: string;
    memo: string;
    status: string;
    lines: Array<{
      accountCode: string;
      accountName: string;
      debit: number;
      credit: number;
      description: string | null;
    }>;
  }>;
  audit: Array<{ id: string; action: string; summary: string | null; createdAt: string }>;
}

const btnCls =
  "inline-flex h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-700 hover:bg-slate-50";
const menuCls =
  "absolute right-0 z-30 mt-1.5 w-[260px] overflow-hidden rounded-xl border border-slate-200 bg-white py-1.5 shadow-lg";
const menuItemCls =
  "flex w-full items-center gap-2.5 px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-50";

export function KembaliButton({ href, label }: { href: string; label: string }) {
  return (
    <Link
      prefetch={false}
      href={href}
      className="inline-flex h-[38px] w-[104px] items-center justify-center gap-1.5 rounded-lg bg-orange-500 text-sm font-semibold text-white hover:bg-orange-600 lg:hidden"
    >
      <ArrowLeft className="h-4 w-4" />
      {label}
    </Link>
  );
}

export function DetailShareOverflow({
  slug,
  id,
  docNo,
  contactName,
  contactEmail,
  contactPhone,
  grandTotal,
  status,
  middleActions,
  editHref,
  onDelete,
}: {
  slug: DetailSlug;
  id: string;
  docNo: string;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  grandTotal: number;
  status: string;
  // Tombol di antara Bagikan dan overflow (Print, Kirim Tagihan),
  // urutan referensi: Buat Biaya · Bagikan v · Print v · Kirim · ⋮
  middleActions?: React.ReactNode;
  editHref?: string | null;
  onDelete?: (() => void) | null;
}) {
  const router = useRouter();
  const [openMenu, setOpenMenu] = useState<"share" | "overflow" | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<"jurnal" | "audit" | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [voidError, setVoidError] = useState("");
  const [journalData, setJournalData] = useState<JournalData | null>(null);
  const [journalError, setJournalError] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpenMenu(null);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const shareText = `${docNo}${contactName ? ` — ${contactName}` : ""} — Total ${money(grandTotal)}`;
  const pageUrl = typeof window !== "undefined" ? window.location.href : "";

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(pageUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt("Salin link dokumen:", pageUrl);
    }
    setOpenMenu(null);
  }

  async function openJournalModal(kind: "jurnal" | "audit") {
    setOpenMenu(null);
    setModal(kind);
    setJournalError("");
    if (journalData) return;
    const res = await fetch(`/api/documents/meta/${slug}/${id}/journal`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setJournalError(data.error || "Gagal memuat jurnal/audit.");
      return;
    }
    setJournalData(data);
  }

  async function runAction(action: "duplicate" | "void") {
    setOpenMenu(null);
    if (action === "void") {
      setVoidError("");
      setVoidOpen(true);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/documents/meta/${slug}/${id}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(data.error || "Aksi gagal.");
        return;
      }
      if (data.id) router.push(`/${slug}/${data.id}`);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function submitVoid() {
    if (voidReason.trim().length < 3) {
      setVoidError("Alasan pembatalan wajib diisi.");
      return;
    }
    setBusy(true);
    setVoidError("");
    try {
      const res = await fetch(`/api/documents/meta/${slug}/${id}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "void", reason: voidReason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal membatalkan dokumen.");
      setVoidOpen(false);
      setVoidReason("");
      markBootstrapCacheDirty();
      alert(
        data.alreadyVoided
          ? `${docNo} sudah dibatalkan sebelumnya.`
          : slug === "penjualan"
            ? `${docNo} dibatalkan. Stok dan kas/piutang sudah dikembalikan.`
            : `${docNo} dibatalkan (VOID).`,
      );
      router.refresh();
      // Pages statis: router.refresh tidak menjalankan ulang bootstrap,
      // muat ulang halaman agar status VOID tampil.
      if (window.location.hostname.endsWith(".pages.dev")) window.location.reload();
    } catch (e) {
      setVoidError(e instanceof Error ? e.message : "Gagal membatalkan dokumen.");
    } finally {
      setBusy(false);
    }
  }

  const waNumber = (contactPhone || "").replace(/[^0-9]/g, "").replace(/^0/, "62");

  return (
    <div ref={wrapRef} className="relative flex flex-wrap items-center gap-2">
      <div className="relative">
        <button type="button" className={btnCls} onClick={() => setOpenMenu(openMenu === "share" ? null : "share")}>
          <Share2 className="h-4 w-4" />
          Bagikan
          <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
        </button>
        {openMenu === "share" && (
          <div className={menuCls}>
            <a
              className={menuItemCls}
              href={`mailto:${contactEmail || ""}?subject=${encodeURIComponent(docNo)}&body=${encodeURIComponent(`${shareText}\n${pageUrl}`)}`}
              onClick={() => setOpenMenu(null)}
            >
              <Mail className="h-4 w-4 text-slate-400" /> Email
            </a>
            <a
              className={menuItemCls}
              href={`https://wa.me/${waNumber}?text=${encodeURIComponent(`${shareText}\n${pageUrl}`)}`}
              target="_blank"
              rel="noreferrer"
              onClick={() => setOpenMenu(null)}
            >
              <MessageCircle className="h-4 w-4 text-slate-400" /> WhatsApp
            </a>
            <button type="button" className={menuItemCls} onClick={copyLink}>
              {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Link2 className="h-4 w-4 text-slate-400" />}
              {copied ? "Link tersalin" : "Salin link"}
            </button>
          </div>
        )}
      </div>

      {middleActions}

      <div className="relative">
        <button
          type="button"
          aria-label="Aksi lainnya"
          className="inline-flex h-[38px] w-[28px] items-center justify-center rounded-lg text-slate-700 hover:bg-slate-50"
          onClick={() => setOpenMenu(openMenu === "overflow" ? null : "overflow")}
        >
          <MoreVertical className="h-5 w-5" />
        </button>
        {openMenu === "overflow" && (
          <div className={menuCls}>
            {editHref && (
              <Link prefetch={false} href={editHref} className={menuItemCls} onClick={() => setOpenMenu(null)}>
                <Pencil className="h-4 w-4 text-slate-400" /> Edit
              </Link>
            )}
            <button type="button" className={menuItemCls} onClick={() => openJournalModal("jurnal")}>
              <BookOpen className="h-4 w-4 text-slate-400" /> Jurnal
            </button>
            <button type="button" className={menuItemCls} onClick={() => openJournalModal("audit")}>
              <History className="h-4 w-4 text-slate-400" /> Audit
            </button>
            <button type="button" className={menuItemCls} disabled={busy} onClick={() => runAction("duplicate")}>
              <Copy className="h-4 w-4 text-slate-400" /> Duplikat
            </button>
            {status !== "VOID" && (
              <button
                type="button"
                className={`${menuItemCls} text-red-700 hover:bg-red-50`}
                disabled={busy}
                onClick={() => runAction("void")}
              >
                <Ban className="h-4 w-4" /> {slug === "penjualan" ? "Batalkan Transaksi" : "Void"}
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                className={`${menuItemCls} text-red-700 hover:bg-red-50`}
                onClick={() => {
                  setOpenMenu(null);
                  onDelete();
                }}
              >
                <Trash2 className="h-4 w-4" /> Hapus
              </button>
            )}
          </div>
        )}
      </div>

      {voidOpen && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={() => !busy && setVoidOpen(false)}>
          <div className="w-full max-w-md rounded-t-3xl bg-white p-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-base font-extrabold text-slate-900">
              {slug === "penjualan" ? `Batalkan Transaksi ${docNo}?` : `Void ${docNo}?`}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {slug === "penjualan"
                ? "Jurnal pembalik dibuat, stok dan kas/piutang dikembalikan, tercatat di log. Kasir hanya transaksi sendiri pada shift aktif; tagihan manual hanya Owner."
                : "Dokumen dan jurnalnya menjadi VOID, tercatat di log."}
            </p>
            <label className="mt-4 block text-sm font-bold text-slate-800" htmlFor="detail-void-reason">
              Alasan pembatalan (wajib)
            </label>
            <textarea
              id="detail-void-reason"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              rows={3}
              maxLength={300}
              placeholder="Contoh: salah input / pelanggan batal"
              className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20"
            />
            {voidError && <p className="mt-2 text-sm font-semibold text-rose-700">{voidError}</p>}
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button type="button" disabled={busy} onClick={() => setVoidOpen(false)} className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-extrabold text-slate-700 disabled:opacity-50">
                Kembali
              </button>
              <button type="button" disabled={busy || voidReason.trim().length < 3} onClick={() => void submitVoid()} className="rounded-xl bg-rose-600 px-4 py-3 text-sm font-extrabold text-white disabled:opacity-50">
                {busy ? "Membatalkan…" : slug === "penjualan" ? "Ya, Batalkan" : "Ya, Void"}
              </button>
            </div>
          </div>
        </div>
      )}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4">
          <div className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                {modal === "jurnal" ? `Jurnal ${docNo}` : `Audit ${docNo}`}
              </h2>
              <button
                type="button"
                aria-label="Tutup"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                onClick={() => setModal(null)}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {journalError ? (
              <p className="text-sm text-red-700">{journalError}</p>
            ) : !journalData ? (
              <p className="text-sm text-slate-500">Memuat…</p>
            ) : modal === "jurnal" ? (
              journalData.journals.length === 0 ? (
                <p className="text-sm text-slate-500">Belum ada jurnal untuk dokumen ini.</p>
              ) : (
                <div className="space-y-5">
                  {journalData.journals.map((j) => (
                    <div key={j.id}>
                      <div className="mb-1.5 flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-mono font-semibold text-slate-900">{j.entryNo}</span>
                        <span className="text-slate-500">
                          {new Date(j.transDate).toLocaleDateString("id-ID")}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            j.status === "VOID"
                              ? "bg-red-100 text-red-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {j.status}
                        </span>
                      </div>
                      <p className="mb-2 text-xs text-slate-500">{j.memo}</p>
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                            <th className="py-1.5 pr-2">Akun</th>
                            <th className="py-1.5 pr-2 text-right">Debit</th>
                            <th className="py-1.5 text-right">Kredit</th>
                          </tr>
                        </thead>
                        <tbody>
                          {j.lines.map((l, idx) => (
                            <tr key={idx} className="border-b border-slate-100">
                              <td className="py-1.5 pr-2">
                                <span className="font-mono text-xs text-slate-500">{l.accountCode}</span>{" "}
                                {l.accountName}
                              </td>
                              <td className="py-1.5 pr-2 text-right">
                                {l.debit ? money(l.debit) : "—"}
                              </td>
                              <td className="py-1.5 text-right">
                                {l.credit ? money(l.credit) : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              )
            ) : journalData.audit.length === 0 ? (
              <p className="text-sm text-slate-500">
                Belum ada catatan audit. Dokumen dicatat pada{" "}
                {new Date(journalData.createdAt).toLocaleString("id-ID")}.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {journalData.audit.map((a) => (
                  <li key={a.id} className="text-sm">
                    <span className="font-semibold text-slate-900">{a.action}</span>{" "}
                    <span className="text-slate-600">{a.summary || ""}</span>
                    <span className="block text-xs text-slate-400">
                      {new Date(a.createdAt).toLocaleString("id-ID")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function PantauLog({ pantau }: { pantau?: PantauData | null }) {
  const headline = pantauHeadline(pantau);
  const entries = pantau?.entries ?? [];
  return (
    <div className="overflow-hidden rounded-[10px] border border-slate-200 bg-white">
      <h3 className="border-b border-slate-100 px-6 py-4 text-[15px] font-bold text-slate-900">
        Pantau log perubahan data
      </h3>
      <div className="space-y-2.5 px-6 py-5">
        {headline ? (
          <p className="flex items-center gap-1.5 text-sm font-medium text-blue-600">
            <PenLine className="h-3.5 w-3.5" />
            {headline}
          </p>
        ) : (
          <p className="text-sm text-slate-500">Belum ada catatan perubahan.</p>
        )}
        {entries.slice(1).map((a) => (
          <p key={a.id} className="text-[13px] text-slate-600">
            <span className="font-semibold text-slate-800">{a.action}</span>{" "}
            {a.summary || ""}
            {a.userName ? ` · ${a.userName}` : ""}
          </p>
        ))}
      </div>
    </div>
  );
}

export function metaEntries(
  slug: DetailSlug,
  id: string,
  meta: DocumentMeta | null | undefined,
  contactLabel: string,
): Array<[string, React.ReactNode]> {
  if (!meta) return [];
  const rows: Array<[string, React.ReactNode]> = [];
  if (meta.email) rows.push([`Email ${contactLabel}`, meta.email]);
  if (meta.warehouseName)
    rows.push([
      "Gudang",
      <span key="gudang" className="text-blue-600">{meta.warehouseName}</span>,
    ]);
  if (meta.salespersonName) rows.push(["Salesperson", meta.salespersonName]);
  if (meta.attachmentName) {
    rows.push([
      "Attachment",
      <a
        key="att"
        href={`/api/documents/meta/${slug}/${id}/attachment`}
        className="font-medium text-blue-600 hover:underline"
      >
        {meta.attachmentName}
      </a>,
    ]);
  }
  const itemTags = (meta.itemTags || []).filter(Boolean);
  if (itemTags.length) rows.push(["Tag Peritem", itemTags.join(", ")]);
  return rows;
}

export function DocumentMetaDisplay({
  slug,
  id,
  meta,
  contactLabel,
}: {
  slug: DetailSlug;
  id: string;
  meta?: DocumentMeta | null;
  contactLabel: string;
}) {
  if (!meta) return null;
  const rows: Array<[string, React.ReactNode]> = [];
  if (meta.email) rows.push([`Email ${contactLabel}`, meta.email]);
  if (meta.warehouseName) rows.push(["Gudang", meta.warehouseName]);
  if (meta.salespersonName) rows.push(["Salesperson", meta.salespersonName]);
  if (meta.attachmentName) {
    rows.push([
      "Attachment",
      <a
        key="att"
        href={`/api/documents/meta/${slug}/${id}/attachment`}
        className="font-medium text-blue-600 hover:underline"
      >
        {meta.attachmentName}
      </a>,
    ]);
  }
  const itemTags = (meta.itemTags || []).filter(Boolean);
  if (itemTags.length) rows.push(["Tag Peritem", itemTags.join(", ")]);
  if (rows.length === 0) return null;
  return (
    <div className="grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 text-sm sm:grid-cols-3 lg:grid-cols-5">
      {rows.map(([label, value]) => (
        <div key={label}>
          <div className="text-xs text-slate-400">{label}</div>
          <div className="font-medium text-slate-900">{value}</div>
        </div>
      ))}
    </div>
  );
}
