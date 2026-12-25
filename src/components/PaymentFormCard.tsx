"use client";

// Form Terima/Kirim pembayaran mengikuti susunan referensi user
// (Kledo): kartu putih, dua kolom desktop / satu kolom mobile
// urutan sama — Total Dibayar, Nomor, Tgl. Pembayaran
// DD/MM/YYYY, Dibayar Ke/Dari (akun berkode), Referensi, Tag,
// Attachment, + Pemotongan, Total besar rata kanan, tombol biru
// + Tambah Pembayaran. Semua field berfungsi: nomor pratinjau
// urutan PAY, referensi/tag/pemotongan/attachment tersimpan
// server (lihat src/lib/payment-extras.ts).

import { useRef, useState } from "react";
import { Calendar, ChevronRight, CircleHelp, Paperclip, Plus, X } from "lucide-react";
import { CurrencyInput } from "@/components/CurrencyInput";

export interface PaymentFormValues {
  cashAccountId: string;
  paymentDate: string;
  amount: number;
  method: string;
  reference: string;
  tag: string;
  deductionAmount: number;
  deductionAccountId: string;
  attachment: File | null;
}

export interface PaymentAccountOption {
  id: string;
  code?: string;
  name: string;
  balance?: number;
}

const numFmt = (v: number) => Math.round(Number(v) || 0).toLocaleString("id-ID");
const money = (v: number) =>
  new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(v || 0);

function isoToDisplay(iso: string): string {
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}/${m}/${y}` : "";
}

function displayToIso(display: string): string | null {
  const match = display.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  const [, d, m, y] = match;
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  if (
    date.getFullYear() !== Number(y) ||
    date.getMonth() !== Number(m) - 1 ||
    date.getDate() !== Number(d)
  ) {
    return null;
  }
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

function methodForAccount(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes("qris")) return "QRIS";
  if (lower.includes("kas") || lower.includes("tunai")) return "Tunai";
  return "Transfer Bank";
}

function Label({
  required,
  help,
  children,
}: {
  required?: boolean;
  help?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="mb-1.5 flex items-center gap-1.5 text-sm text-slate-800">
      {required && <span className="text-red-500">*</span>}
      {children}
      {help && (
        <span title={help} className="text-slate-400">
          <CircleHelp className="h-4 w-4" />
        </span>
      )}
    </label>
  );
}

const inputCls =
  "w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20";

export function PaymentFormCard({
  title,
  accountLabel,
  cashAccounts,
  lockedAccount,
  initialAmount,
  initialDate,
  nextPaymentNo,
  deductionAccounts,
  paymentTags,
  disabledReason,
  onSubmit,
}: {
  title: string;
  accountLabel: string;
  cashAccounts: PaymentAccountOption[];
  /** Kasir: akun kas shift terkunci (pengganti select). */
  lockedAccount?: { id: string; name: string; code?: string } | null;
  initialAmount: number;
  initialDate: string;
  nextPaymentNo?: string;
  deductionAccounts: PaymentAccountOption[];
  paymentTags: string[];
  disabledReason?: string | null;
  onSubmit: (values: PaymentFormValues) => Promise<string | null>;
}) {
  const [amount, setAmount] = useState(String(Math.round(initialAmount)));
  const [dateDisplay, setDateDisplay] = useState(isoToDisplay(initialDate));
  const [cashAccountId, setCashAccountId] = useState(
    lockedAccount?.id || cashAccounts[0]?.id || ""
  );
  const [reference, setReference] = useState("");
  const [tag, setTag] = useState("");
  const [attachmentOpen, setAttachmentOpen] = useState(false);
  const [attachment, setAttachment] = useState<File | null>(null);
  const [deductionOpen, setDeductionOpen] = useState(false);
  const [deductionAmount, setDeductionAmount] = useState("");
  const [deductionAccountId, setDeductionAccountId] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const datePickerRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const amountNum = Number(amount) || 0;
  const deductionNum = deductionOpen ? Number(deductionAmount) || 0 : 0;
  const totalCash = Math.max(amountNum - deductionNum, 0);
  const selectedAccount =
    lockedAccount ?? cashAccounts.find((a) => a.id === cashAccountId);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const isoDate = displayToIso(dateDisplay);
    if (!isoDate) {
      setError("Tgl. Pembayaran wajib format DD/MM/YYYY.");
      return;
    }
    if (disabledReason) {
      setError(disabledReason);
      return;
    }
    if (!cashAccountId) {
      setError("Akun kas pembayaran belum tersedia.");
      return;
    }
    if (deductionNum > amountNum) {
      setError("Pemotongan tidak boleh melebihi Total Dibayar.");
      return;
    }
    if (deductionNum > 0 && !deductionAccountId) {
      setError("Pilih akun pemotongan terlebih dahulu.");
      return;
    }
    if (attachment && attachment.size > 5 * 1024 * 1024) {
      setError("Ukuran attachment maksimal 5 MB.");
      return;
    }
    setLoading(true);
    try {
      const submitError = await onSubmit({
        cashAccountId,
        paymentDate: isoDate,
        amount: amountNum,
        method: methodForAccount(selectedAccount?.name || ""),
        reference: reference.trim(),
        tag: tag.trim(),
        deductionAmount: deductionNum,
        deductionAccountId: deductionNum > 0 ? deductionAccountId : "",
        attachment,
      });
      if (submitError) {
        setError(submitError);
        return;
      }
      setReference("");
      setTag("");
      setAttachment(null);
      setDeductionAmount("");
      setDeductionOpen(false);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs"
    >
      <h2 className="border-b border-slate-100 px-5 py-4 text-base font-bold text-slate-900 lg:px-6">
        {title}
      </h2>
      <div className="space-y-5 p-5 lg:p-6">
        {error && (
          <div className="rounded-lg bg-red-50 p-3 text-xs text-red-700">{error}</div>
        )}
        {disabledReason && (
          <div className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
            {disabledReason}
          </div>
        )}

        <div className="grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2">
          <div>
            <Label required>Total Dibayar</Label>
            <CurrencyInput
              value={amount}
              onValueChange={setAmount}
              className={`${inputCls} text-right`}
            />
          </div>
          <div>
            <Label help="Nomor pembayaran berikutnya dari urutan PAY; nomor resmi ditetapkan saat disimpan.">
              Nomor
            </Label>
            <input
              disabled
              value={nextPaymentNo || "Otomatis"}
              className={`${inputCls} bg-slate-50 text-slate-600`}
            />
          </div>

          <div>
            <Label required>Tgl. Pembayaran</Label>
            <div className="relative">
              <input
                value={dateDisplay}
                onChange={(e) => setDateDisplay(e.target.value)}
                placeholder="DD/MM/YYYY"
                inputMode="numeric"
                className={`${inputCls} pr-11`}
              />
              <button
                type="button"
                aria-label="Pilih tanggal pembayaran"
                onClick={() => datePickerRef.current?.showPicker?.()}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <Calendar className="h-4.5 w-4.5" />
              </button>
              <input
                ref={datePickerRef}
                type="date"
                aria-hidden="true"
                tabIndex={-1}
                className="pointer-events-none absolute bottom-0 right-0 h-0 w-0 opacity-0"
                onChange={(e) => {
                  if (e.target.value) setDateDisplay(isoToDisplay(e.target.value));
                }}
              />
            </div>
          </div>
          <div>
            <Label required>{accountLabel}</Label>
            {lockedAccount ? (
              <div className={`${inputCls} bg-slate-50 text-slate-700`}>
                {lockedAccount.code ? `${lockedAccount.code} ` : ""}
                {lockedAccount.name}
              </div>
            ) : (
              <select
                value={cashAccountId}
                onChange={(e) => setCashAccountId(e.target.value)}
                className={inputCls}
              >
                {cashAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code ? `${a.code} ` : ""}
                    {a.name}
                    {a.balance !== undefined ? ` (${money(a.balance)})` : ""}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <Label help="Referensi pembayaran, mis. nomor bukti transfer. Tersimpan di riwayat pembayaran.">
              Referensi
            </Label>
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Referensi"
              className={inputCls}
            />
          </div>
          <div>
            <Label help="Tag bebas untuk mengelompokkan pembayaran; tag yang pernah dipakai muncul sebagai pilihan.">
              Tag
            </Label>
            <input
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder="Pilih tag"
              list="payment-tags"
              className={inputCls}
            />
            <datalist id="payment-tags">
              {paymentTags.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setAttachmentOpen((open) => !open)}
              aria-expanded={attachmentOpen}
              className="flex w-full items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-left text-sm font-medium text-slate-800 hover:bg-slate-100"
            >
              <ChevronRight
                className={`h-4 w-4 text-slate-500 transition ${attachmentOpen ? "rotate-90" : ""}`}
              />
              Attachment
              {attachment && (
                <span className="ml-auto inline-flex max-w-[55%] items-center gap-1 truncate text-xs font-semibold text-blue-700">
                  <Paperclip className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{attachment.name}</span>
                </span>
              )}
            </button>
            {attachmentOpen && (
              <div className="mt-2 rounded-lg border border-dashed border-slate-300 p-3">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="hidden"
                  onChange={(e) => setAttachment(e.target.files?.[0] ?? null)}
                />
                {attachment ? (
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate font-medium text-slate-700">
                      {attachment.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAttachment(null);
                        if (fileRef.current) fileRef.current.value = "";
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                    >
                      <X className="h-3.5 w-3.5" /> Hapus
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                  >
                    Pilih berkas bukti pembayaran (JPG/PNG/WebP/PDF, maks 5 MB)
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="flex items-start justify-end pt-1 md:pt-8">
            {!deductionOpen && (
              <button
                type="button"
                onClick={() => setDeductionOpen(true)}
                className="inline-flex items-center gap-1.5 text-sm font-bold text-blue-600 hover:text-blue-700"
              >
                <Plus className="h-4 w-4" /> Pemotongan
              </button>
            )}
          </div>
        </div>

        {deductionOpen && (
          <div className="grid grid-cols-1 gap-x-6 gap-y-5 rounded-xl border border-slate-200 bg-slate-50/60 p-4 md:grid-cols-2">
            <div>
              <Label>Akun Pemotongan</Label>
              <select
                value={deductionAccountId}
                onChange={(e) => setDeductionAccountId(e.target.value)}
                className={inputCls}
              >
                <option value="">Pilih akun pemotongan</option>
                {deductionAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code ? `${a.code} ` : ""}
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label>Jumlah Pemotongan</Label>
              <div className="flex gap-2">
                <CurrencyInput
                  value={deductionAmount}
                  onValueChange={setDeductionAmount}
                  className={`${inputCls} text-right`}
                />
                <button
                  type="button"
                  aria-label="Batalkan pemotongan"
                  onClick={() => {
                    setDeductionOpen(false);
                    setDeductionAmount("");
                    setDeductionAccountId("");
                  }}
                  className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 text-slate-500 hover:bg-slate-50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Pemotongan mengurangi uang kas yang bergerak; sisa tagihan berkurang
                sebesar Total Dibayar.
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-col items-end gap-3">
          {deductionNum > 0 && (
            <div className="w-full max-w-sm space-y-1 text-sm text-slate-600">
              <div className="flex items-center justify-between">
                <span>Total Dibayar</span>
                <span>{numFmt(amountNum)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Pemotongan</span>
                <span>-{numFmt(deductionNum)}</span>
              </div>
            </div>
          )}
          <div className="flex w-full max-w-sm items-center justify-between">
            <span className="text-base font-bold text-slate-900">Total</span>
            <span className="text-xl font-extrabold text-slate-900">{numFmt(totalCash)}</span>
          </div>
          <button
            type="submit"
            disabled={loading || !(amountNum > 0) || Boolean(disabledReason)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {loading ? "Menyimpan..." : "Tambah Pembayaran"}
          </button>
        </div>
      </div>
    </form>
  );
}
