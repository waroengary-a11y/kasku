"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Ban,
  BookOpen,
  Check,
  Copy,
  History,
  Link2,
  Mail,
  MessageCircle,
  MoreVertical,
  Share2,
  X,
} from "lucide-react";
import type { DocumentMeta } from "@/lib/document-meta-core";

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
}: {
  slug: DetailSlug;
  id: string;
  docNo: string;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  grandTotal: number;
  status: string;
}) {
  const router = useRouter();
  const [openMenu, setOpenMenu] = useState<"share" | "overflow" | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<"jurnal" | "audit" | null>(null);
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
    if (
      action === "void" &&
      !confirm(
        `Batalkan (VOID) ${docNo}? Status dokumen dan jurnalnya menjadi VOID. Pembayaran yang sudah tercatat tidak dihapus otomatis.`,
      )
    ) {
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
      if (action === "duplicate" && data.id) {
        router.push(`/${slug}/${data.id}`);
      }
      router.refresh();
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

      <div className="relative">
        <button
          type="button"
          aria-label="Aksi lainnya"
          className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          onClick={() => setOpenMenu(openMenu === "overflow" ? null : "overflow")}
        >
          <MoreVertical className="h-4 w-4" />
        </button>
        {openMenu === "overflow" && (
          <div className={menuCls}>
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
                <Ban className="h-4 w-4" /> Void
              </button>
            )}
          </div>
        )}
      </div>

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

export function PantauLog({
  slug,
  id,
  docNo,
  transDate,
}: {
  slug: DetailSlug;
  id: string;
  docNo: string;
  transDate: string;
}) {
  const [audit, setAudit] = useState<JournalData["audit"] | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/documents/meta/${slug}/${id}/journal`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (alive && data) setAudit(data.audit || []);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [slug, id]);

  return (
    <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-5">
      <h3 className="text-sm font-bold text-slate-900">Pantau log perubahan data</h3>
      <p className="text-xs text-blue-600">
        {docNo} dicatat pada {new Date(transDate).toLocaleDateString("id-ID")}
      </p>
      {audit?.map((a) => (
        <p key={a.id} className="text-xs text-slate-600">
          <span className="font-semibold text-slate-800">{a.action}</span> {a.summary || ""}{" "}
          <span className="text-slate-400">
            · {new Date(a.createdAt).toLocaleString("id-ID")}
          </span>
        </p>
      ))}
    </div>
  );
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
