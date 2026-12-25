"use client";

// Detail dokumen alur pola Kledo: Kembali oranye, kartu radius 28,
// judul Nomor - Status, Bagikan Email/WhatsApp/Salin link, Print,
// Ubah, overflow aksi (status/konversi/duplikat/void), meta dua
// kolom, item tanpa header tebal, ringkasan, blok Buat Pengiriman/
// Tagihan qty sebagian (pemesanan/pesanan pembelian), log Pantau.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowLeft,
  Copy,
  Mail,
  MessageCircle,
  MoreVertical,
  Paperclip,
  Pencil,
  Printer,
  Share2,
} from "lucide-react";
import { FlowStatusPill } from "@/components/DocumentFlowClient";
import {
  FLOW_ACTION_LABEL,
  FLOW_CONFIG,
  flowActions,
  remainingQty,
  type FlowAction,
  type FlowKind,
} from "@/lib/document-flow-core";
import type { FlowDocDetail } from "@/lib/document-flow-core";

const fmtNum = (v: number) => Math.round(v || 0).toLocaleString("id-ID");
const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("id-ID", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—";

export function DocumentFlowDetailClient({
  kind,
  doc,
  companyName,
}: {
  kind: FlowKind;
  doc: FlowDocDetail;
  companyName: string;
}) {
  const cfg = FLOW_CONFIG[kind];
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>({});

  const actions = flowActions(kind, doc.displayStatus);
  const partialKind = kind === "pemesanan" || kind === "pesanan-pembelian";
  const shareText = `${cfg.docLabel} ${doc.docNo} dari ${companyName} untuk ${doc.contact.name}, total Rp${fmtNum(doc.grandTotal)}.`;
  const shareUrl = typeof window !== "undefined" ? window.location.href : "";

  async function runAction(action: FlowAction, withQuantities = false) {
    if (action === "void" && !confirm(`Void ${cfg.docLabel} ${doc.docNo}? Dokumen tidak bisa diubah lagi.`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    setMenuOpen(false);
    try {
      const qtyPayload: Record<string, number> = {};
      if (withQuantities) {
        for (const item of doc.items) {
          if (item.id && quantities[item.id] !== undefined && quantities[item.id] !== "") {
            qtyPayload[item.id] = Number(quantities[item.id]) || 0;
          }
        }
      }
      const res = await fetch(`/api/documents/${kind}/${doc.id}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, quantities: qtyPayload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal menjalankan aksi.");
      if (data.created?.path && action !== "buat-tagihan") {
        router.push(data.created.path);
      } else if (data.created?.path) {
        setNotice(`${data.message} Membuka tagihan…`);
        router.push(data.created.path);
      } else {
        setNotice(data.message || "Berhasil.");
        router.refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menjalankan aksi.");
    } finally {
      setBusy(false);
    }
  }

  const metaLeft: Array<[string, React.ReactNode]> = [
    [cfg.contactLabel, <span key="c" className="font-semibold text-blue-600">{doc.contact.name}</span>],
    ["Tanggal", fmtDate(doc.transDate)],
    ["Nomor", doc.docNo],
  ];
  if (doc.dueDate) metaLeft.push(["Termin / Jatuh Tempo", fmtDate(doc.dueDate)]);
  const metaRight: Array<[string, React.ReactNode]> = [];
  if (cfg.secondDate) metaRight.push([cfg.secondDate.label, fmtDate(doc[cfg.secondDate.key])]);
  metaRight.push(["Referensi", doc.reference || "—"]);
  if (cfg.module === "penjualan") metaRight.push(["Salesperson", doc.salespersonName || "—"]);
  metaRight.push(["Gudang", doc.warehouseName || "—"]);
  metaRight.push([
    "Tag",
    doc.tag ? (
      <span key="t" className="inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
        {doc.tag}
      </span>
    ) : (
      "—"
    ),
  ]);
  if (doc.sourceDocNo) metaRight.push(["Dari Dokumen", doc.sourceDocNo]);
  if (doc.convertedDocNo) metaRight.push(["Sudah Jadi", doc.convertedDocNo]);

  return (
    <div className="space-y-5 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          prefetch={false}
          href={cfg.basePath}
          className="inline-flex h-[38px] items-center gap-1.5 rounded-lg bg-orange-500 px-4 text-sm font-semibold text-white hover:bg-orange-600"
        >
          <ArrowLeft className="h-4 w-4" /> Kembali
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <button
              type="button"
              onClick={() => setShareOpen((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50"
            >
              <Share2 className="h-4 w-4 text-slate-500" /> Bagikan
            </button>
            {shareOpen && (
              <div className="absolute right-0 z-30 mt-2 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl">
                <a
                  href={`mailto:${doc.email || doc.contact.email || ""}?subject=${encodeURIComponent(`${cfg.docLabel} ${doc.docNo}`)}&body=${encodeURIComponent(`${shareText}\n${shareUrl}`)}`}
                  className="flex items-center gap-2 px-4 py-2.5 text-[13px] text-slate-700 hover:bg-slate-50"
                >
                  <Mail className="h-4 w-4 text-slate-500" /> Email
                </a>
                <a
                  href={`https://wa.me/${(doc.contact.phone || "").replace(/[^0-9]/g, "")}?text=${encodeURIComponent(`${shareText}\n${shareUrl}`)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 px-4 py-2.5 text-[13px] text-slate-700 hover:bg-slate-50"
                >
                  <MessageCircle className="h-4 w-4 text-slate-500" /> WhatsApp
                </a>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(shareUrl);
                    setNotice("Link dokumen disalin.");
                    setShareOpen(false);
                  }}
                  className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] text-slate-700 hover:bg-slate-50"
                >
                  <Copy className="h-4 w-4 text-slate-500" /> Salin Link
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50"
          >
            <Printer className="h-4 w-4 text-slate-500" /> Print
          </button>
          {doc.displayStatus !== "VOID" && (
            <Link
              prefetch={false}
              href={`${cfg.basePath}/${doc.id}/edit`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50"
            >
              <Pencil className="h-4 w-4 text-slate-500" /> Ubah
            </Link>
          )}
          <div className="relative">
            <button
              type="button"
              aria-label="Aksi lainnya"
              onClick={() => setMenuOpen((v) => !v)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
            >
              <MoreVertical className="h-4 w-4" />
            </button>
            {menuOpen && (
              <div className="absolute right-0 z-30 mt-2 w-[260px] overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl">
                {actions.map((action) => (
                  <button
                    key={action}
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction(action)}
                    className={`flex w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] hover:bg-slate-50 disabled:opacity-60 ${
                      action === "void" ? "text-rose-600" : "text-slate-700"
                    }`}
                  >
                    {action === "buat-tagihan" && cfg.module === "pembelian"
                      ? "Buat Tagihan Pembelian"
                      : action === "buat-pengiriman" && kind === "pesanan-pembelian"
                        ? "Buat Pengiriman Pembelian"
                        : FLOW_ACTION_LABEL[action]}
                  </button>
                ))}
                <div className="border-t border-slate-100 px-4 py-2.5 text-[11px] leading-relaxed text-slate-500">
                  Dokumen alur belum membuat jurnal. Jurnal tercatat saat jadi Tagihan.
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">{error}</div>}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-700">{notice}</div>
      )}

      <div className="space-y-6 rounded-[28px] border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[32px] font-bold leading-tight text-slate-900">
            {cfg.docLabel} - {doc.docNo}
          </h1>
          <FlowStatusPill status={doc.displayStatus} />
        </div>

        <div className="grid grid-cols-1 gap-6 border-b border-slate-100 pb-5 text-sm md:grid-cols-[55%_45%]">
          <dl className="space-y-2">
            {metaLeft.map(([label, value]) => (
              <div key={label} className="flex gap-3">
                <dt className="w-40 shrink-0 text-slate-400">{label}</dt>
                <dd className="font-medium text-slate-900">{value}</dd>
              </div>
            ))}
            {doc.contact.address && (
              <div className="flex gap-3">
                <dt className="w-40 shrink-0 text-slate-400">Alamat</dt>
                <dd className="text-slate-600">{doc.contact.address}</dd>
              </div>
            )}
          </dl>
          <dl className="space-y-2">
            {metaRight.map(([label, value]) => (
              <div key={label} className="flex gap-3">
                <dt className="w-40 shrink-0 text-slate-400">{label}</dt>
                <dd className="font-medium text-slate-900">{value}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-slate-100">
              {doc.items.map((item) => (
                <tr key={item.id}>
                  <td className="py-3 pr-3">
                    <div className="font-medium text-blue-600">{item.description}</div>
                    <div className="text-xs text-slate-400">
                      {item.qty} {item.unit} × {fmtNum(item.unitPrice)}
                      {item.discountPct > 0 ? ` · diskon ${item.discountPct}%` : ""}
                      {item.taxRate > 0 ? ` · pajak ${item.taxRate}%` : ""}
                      {item.tag ? ` · tag ${item.tag}` : ""}
                      {partialKind
                        ? ` · ${kind === "pemesanan" ? "terkirim" : "diterima"} ${item.deliveredQty}, ditagih ${item.invoicedQty}`
                        : ""}
                    </div>
                  </td>
                  <td className="py-3 text-right font-medium text-slate-900">{fmtNum(item.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {doc.items.length === 0 && (
            <p className="py-4 text-sm text-slate-400">
              Dokumen lama tanpa rincian item tersimpan. Ubah dokumen untuk mengisi item.
            </p>
          )}
        </div>

        <div className="flex justify-end">
          <div className="w-full max-w-[420px] space-y-1.5 text-sm">
            <div className="flex justify-between text-slate-600">
              <span>Sub Total</span>
              <span>{fmtNum(doc.subtotal)}</span>
            </div>
            {doc.discountTotal > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>Diskon</span>
                <span>-{fmtNum(doc.discountTotal)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-600">
              <span>Pajak</span>
              <span>{fmtNum(doc.taxTotal)}</span>
            </div>
            {doc.shippingFee > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>Biaya Pengiriman</span>
                <span>{fmtNum(doc.shippingFee)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-bold text-slate-900">
              <span>Total</span>
              <span>{fmtNum(doc.grandTotal)}</span>
            </div>
            {kind === "pemesanan" && doc.paidAmount > 0 && (
              <>
                <div className="flex justify-between text-slate-600">
                  <span>Uang Muka / DP</span>
                  <span>{fmtNum(doc.paidAmount)}</span>
                </div>
                <div className="flex justify-between font-semibold text-slate-800">
                  <span>Sisa</span>
                  <span>{fmtNum(Math.max(0, doc.grandTotal - doc.paidAmount))}</span>
                </div>
              </>
            )}
          </div>
        </div>

        {(doc.notes || doc.terms || doc.shippingAddress || doc.attachmentName) && (
          <div className="space-y-2 border-t border-slate-100 pt-4 text-sm text-slate-600">
            {doc.notes && (
              <p>
                <span className="font-semibold text-slate-800">Pesan: </span>
                {doc.notes}
              </p>
            )}
            {doc.terms && (
              <p>
                <span className="font-semibold text-slate-800">Syarat &amp; Ketentuan: </span>
                {doc.terms}
              </p>
            )}
            {doc.shippingAddress && (
              <p>
                <span className="font-semibold text-slate-800">Info Pengiriman: </span>
                {doc.shippingAddress}
                {doc.shippingCourier ? ` · ${doc.shippingCourier}` : ""}
              </p>
            )}
            {doc.attachmentName && (
              <p>
                <a
                  href={`/api/documents/${kind}/${doc.id}/attachment`}
                  className="inline-flex items-center gap-1.5 font-medium text-blue-600 hover:underline"
                >
                  <Paperclip className="h-4 w-4" /> {doc.attachmentName}
                </a>
              </p>
            )}
          </div>
        )}

        {partialKind && doc.displayStatus !== "VOID" && doc.displayStatus !== "CLOSED" && (
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-sm font-bold text-slate-900">
              Buat {kind === "pemesanan" ? "Pengiriman / Tagihan" : "Pengiriman Pembelian / Tagihan Pembelian"} Sebagian
            </div>
            <p className="text-xs leading-relaxed text-slate-500">
              Kosongkan qty untuk mengambil seluruh sisa. Qty tidak bisa melebihi sisa per item.
            </p>
            <div className="space-y-2">
              {doc.items.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 text-sm">
                  <span className="min-w-0 flex-1 truncate text-slate-700">
                    {item.description}
                    <span className="text-xs text-slate-400">
                      {" "}
                      · sisa {kind === "pemesanan" ? "kirim" : "terima"}{" "}
                      {remainingQty(item.qty, item.deliveredQty)}, sisa tagih{" "}
                      {remainingQty(item.qty, item.invoicedQty)}
                    </span>
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Qty"
                    value={item.id ? quantities[item.id] ?? "" : ""}
                    onChange={(e) =>
                      item.id && setQuantities((prev) => ({ ...prev, [item.id as string]: e.target.value }))
                    }
                    className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-right text-sm"
                  />
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction("buat-pengiriman", true)}
                className="rounded-lg border border-blue-300 bg-white px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-60"
              >
                {kind === "pemesanan" ? "Buat Pengiriman" : "Buat Pengiriman Pembelian"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction("buat-tagihan", true)}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {kind === "pemesanan" ? "Buat Tagihan" : "Buat Tagihan Pembelian"}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-[28px] border border-slate-200 bg-white p-6">
        <h2 className="text-sm font-bold text-slate-900">Pantau</h2>
        {doc.audit.length === 0 ? (
          <p className="mt-2 text-sm text-slate-400">
            Belum ada log perubahan tercatat untuk dokumen ini.
            {doc.createdByName ? ` Dibuat oleh ${doc.createdByName}.` : ""}
          </p>
        ) : (
          <ul className="mt-3 space-y-2.5 text-sm text-slate-600">
            {doc.audit.map((a) => (
              <li key={a.id} className="flex flex-wrap gap-x-3 gap-y-0.5">
                <span className="text-xs text-slate-400">
                  {new Date(a.createdAt).toLocaleString("id-ID")}
                </span>
                <span>{a.summary || a.action}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
