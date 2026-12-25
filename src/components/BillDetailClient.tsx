"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil, Printer, Trash2 } from "lucide-react";
import {
  PaymentFormCard,
  type PaymentAccountOption,
  type PaymentFormValues,
} from "@/components/PaymentFormCard";
import { PrintableDocument } from "@/components/PrintableDocument";
import {
  DetailShareOverflow,
  DocumentMetaDisplay,
  KembaliButton,
  PantauLog,
} from "@/components/DetailHeaderActions";
import type { DocumentMeta } from "@/lib/document-meta-core";


interface PaymentHistory {
  id: string;
  allocatedAmount: number;
  payment: {
    id: string;
    paymentNo: string;
    paymentDate: string;
    amount: number;
    method: string;
    reference?: string | null;
    tag?: string | null;
    deductionAmount?: number;
    attachmentName?: string | null;
  };
}

interface BillDetail {
  id: string;
  billNo: string;
  reference?: string | null;
  tag?: string | null;
  transDate: string;
  dueDate: string;
  status: string;
  subtotal: number;
  taxTotal: number;
  grandTotal: number;
  paidAmount: number;
  balanceDue: number;
  contact: { id: string; name: string; email: string | null; phone: string | null; address: string | null };
  items: Array<{
    id: string;
    description: string;
    qty: number;
    unitCost: number;
    taxRate: number;
    lineTotal: number;
  }>;
}

const money = (v: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(v || 0);

const numFmt = (v: number) => Math.round(Number(v) || 0).toLocaleString("id-ID");

export function BillDetailClient({
  company,
  bill,
  payments,
  cashAccounts,
  initialDate,
  isOwner,
  shiftCashAccount,
  nextPaymentNo,
  deductionAccounts = [],
  paymentTags = [],
  meta,
}: {
  company: { name: string; address: string | null; phone: string | null; email: string | null };
  bill: BillDetail;
  payments: PaymentHistory[];
  cashAccounts: Array<{ id: string; code?: string; name: string; balance: number }>;
  initialDate: string;
  isOwner: boolean;
  nextPaymentNo?: string;
  deductionAccounts?: PaymentAccountOption[];
  paymentTags?: string[];
  meta?: DocumentMeta | null;
  // Akun kas shift OPEN milik kasir ini; null = belum buka shift (pembayaran
  // tunai diblokir). Owner tidak memakainya: tetap memilih akun kas manual.
  shiftCashAccount: { id: string; name: string } | null;
}) {
  const router = useRouter();
  const cashierBlocked = !isOwner && !shiftCashAccount;

  async function handlePay(values: PaymentFormValues): Promise<string | null> {
    if (cashierBlocked) {
      return "Shift belum dibuka. Buka shift dulu di Kasir POS untuk membayar tunai dari akun kas shift aktif.";
    }
    const form = new FormData();
    form.set("cashAccountId", values.cashAccountId);
    form.set("paymentDate", values.paymentDate);
    form.set("amount", String(values.amount));
    form.set("method", values.method);
    form.set("reference", values.reference);
    form.set("tag", values.tag);
    form.set("deductionAmount", String(values.deductionAmount));
    form.set("deductionAccountId", values.deductionAccountId);
    if (values.attachment) form.set("attachment", values.attachment);
    const res = await fetch(`/api/purchases/invoices/${bill.id}/payment`, {
      method: "POST",
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return data.error || "Gagal mencatat pembayaran.";
    router.refresh();
    return null;
  }

  async function handleDelete() {
    if (!confirm("Hapus tagihan pembelian ini? Jurnal dan pembayaran terkait akan dibalik, lalu stok pembelian dikurangi. Jika stok tidak cukup, ada pembayaran bersama, atau data tidak cocok, transaksi tidak akan dihapus.")) return;
    const res = await fetch(`/api/purchases/invoices/${bill.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert(data.error || "Gagal menghapus tagihan pembelian.");
      return;
    }
    router.push("/pembelian");
    router.refresh();
  }

  const statusColors: Record<string, string> = {
    OPEN: "bg-blue-100 text-blue-800",
    PARTIAL: "bg-orange-100 text-orange-800",
    PAID: "bg-green-100 text-green-800",
    VOID: "bg-red-100 text-red-800",
  };
  const statusLabels: Record<string, string> = {
    OPEN: "Belum Lunas",
    PARTIAL: "Dibayar Sebagian",
    PAID: "Lunas",
    VOID: "Dibatalkan",
  };

  const totalQty = bill.items.reduce((s, it) => s + Number(it.qty), 0);

  return (
    <>
      <PrintableDocument
        docTitle="Tagihan Pembelian"
        docNo={bill.billNo}
        transDate={bill.transDate}
        dueDate={bill.dueDate}
        company={company}
        contactLabel="Supplier / Dari"
        contact={bill.contact}
        items={bill.items.map((it) => ({
          id: it.id,
          description: it.description,
          qty: it.qty,
          unitPrice: it.unitCost,
          taxRate: it.taxRate,
          lineTotal: it.lineTotal,
        }))}
        subtotal={bill.subtotal}
        grandTotal={bill.grandTotal}
        payments={payments.map((p) => ({
          id: p.id,
          paymentNo: p.payment.paymentNo,
          paymentDate: p.payment.paymentDate,
          method: p.payment.method,
          allocatedAmount: p.allocatedAmount,
        }))}
        balanceDue={bill.balanceDue}
      />
      <div className="space-y-5 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <KembaliButton href="/pembelian" label="Kembali" />
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl font-bold text-slate-900 font-mono">{bill.billNo}</h1>
              <span className={`text-xs px-2.5 py-0.5 rounded-full font-semibold ${statusColors[bill.status] || "bg-slate-100"}`}>
                {statusLabels[bill.status] || bill.status}
              </span>
            </div>
            <p className="text-xs text-slate-500">Supplier: {bill.contact.name}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <DetailShareOverflow
            slug="pembelian"
            id={bill.id}
            docNo={bill.billNo}
            contactName={bill.contact.name}
            contactEmail={meta?.email || bill.contact.email}
            contactPhone={bill.contact.phone}
            grandTotal={bill.grandTotal}
            status={bill.status}
          />
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-700 hover:bg-slate-50"
          >
            <Printer className="w-4 h-4" />
            Print
          </button>
          {bill.status !== "VOID" && (
            <Link prefetch={false}
              href={`/pembelian/${bill.id}/edit`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-700 hover:bg-slate-50"
            >
              <Pencil className="w-4 h-4" />
              Edit
            </Link>
          )}
          {bill.status !== "VOID" && (
            <button
              onClick={handleDelete}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700 hover:bg-red-100"
            >
              <Trash2 className="w-4 h-4" />
              Hapus
            </button>
          )}
        </div>
      </div>

      <div className="bg-white rounded-[28px] border border-slate-200 p-6 space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 text-sm pb-4 border-b border-slate-100">
          <div>
            <div className="text-xs text-slate-400">Supplier</div>
            <div className="font-semibold text-blue-600">{bill.contact.name}</div>
            <div className="text-xs text-slate-500">{bill.contact.address || bill.contact.phone || ""}</div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Tanggal Transaksi</div>
            <div className="font-medium text-slate-900">
              {new Date(bill.transDate).toLocaleDateString("id-ID")}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Jatuh Tempo</div>
            <div className="font-medium text-slate-900">
              {new Date(bill.dueDate).toLocaleDateString("id-ID")}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Referensi</div>
            <div className="font-medium text-slate-900">{bill.reference || "—"}</div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Tag</div>
            <div className="font-medium text-slate-900">{bill.tag || "—"}</div>
          </div>
        </div>

        <DocumentMetaDisplay slug="pembelian" id={bill.id} meta={meta} contactLabel="Vendor" />

        <table className="w-full text-sm hidden sm:table">
          <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-500">
            <tr>
              <th className="px-4 py-2.5">Produk / Deskripsi</th>
              <th className="px-4 py-2.5 text-right">Kuantitas</th>
              <th className="px-4 py-2.5 text-right">Harga Beli</th>
              <th className="px-4 py-2.5 text-right">Pajak</th>
              <th className="px-4 py-2.5 text-right">Jumlah</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {bill.items.map((it) => (
              <tr key={it.id}>
                <td className="px-4 py-3 text-blue-600 font-medium">{it.description}</td>
                <td className="px-4 py-3 text-right">{it.qty}</td>
                <td className="px-4 py-3 text-right">{numFmt(it.unitCost)}</td>
                <td className="px-4 py-3 text-right">{it.taxRate > 0 ? `${it.taxRate}%` : ""}</td>
                <td className="px-4 py-3 text-right font-medium">{numFmt(it.lineTotal)}</td>
              </tr>
            ))}
            <tr className="bg-slate-50/50 font-semibold text-slate-800">
              <td className="px-4 py-2.5 text-right">Total Kuantitas</td>
              <td className="px-4 py-2.5 text-right">{totalQty}</td>
              <td colSpan={3}></td>
            </tr>
          </tbody>
        </table>

        {/* Daftar item versi HP: kartu, bukan tabel — isinya 100% sama dengan tabel desktop. */}
        <div className="sm:hidden divide-y divide-slate-100">
          {bill.items.map((it) => (
            <div key={it.id} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="text-blue-600 font-medium text-sm">{it.description}</div>
                <div className="font-semibold text-sm whitespace-nowrap">{numFmt(it.lineTotal)}</div>
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {it.qty} × {numFmt(it.unitCost)}
                {it.taxRate > 0 ? ` · Pajak ${it.taxRate}%` : ""}
              </div>
            </div>
          ))}
          <div className="flex justify-between py-2.5 text-sm font-semibold text-slate-800">
            <span>Total Kuantitas</span>
            <span>{totalQty}</span>
          </div>
        </div>

        <div className="flex justify-end">
          <div className="w-full max-w-sm space-y-2 text-sm">
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="font-medium text-slate-600">Sub Total</span>
              <span className="font-semibold">{numFmt(bill.subtotal)}</span>
            </div>
            {bill.subtotal + bill.taxTotal - bill.grandTotal > 0 && (
              <div className="flex justify-between py-1.5 border-b border-slate-100 text-slate-700">
                <span className="font-medium">Pemotongan / Diskon</span>
                <span className="font-semibold">
                  ({numFmt(bill.subtotal + bill.taxTotal - bill.grandTotal)})
                </span>
              </div>
            )}
            {bill.taxTotal > 0 && (
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="font-medium text-slate-600">Pajak</span>
                <span className="font-semibold">{numFmt(bill.taxTotal)}</span>
              </div>
            )}
            <div className="flex justify-between py-1.5 border-b border-slate-100 font-bold text-slate-900">
              <span>Total</span>
              <span>{numFmt(bill.grandTotal)}</span>
            </div>
            {bill.paidAmount > 0 && (
              <div className="flex justify-between py-1.5 border-b border-slate-100 text-emerald-600 font-medium">
                <span>Sudah Dibayar</span>
                <span>{numFmt(bill.paidAmount)}</span>
              </div>
            )}
            <div className="flex justify-between py-2 text-lg font-bold text-slate-900">
              <span>Sisa Utang</span>
              <span>{numFmt(bill.balanceDue)}</span>
            </div>
          </div>
        </div>
      </div>

      {(bill.status === "OPEN" || bill.status === "PARTIAL") && (
        <PaymentFormCard
          title="Kirim pembayaran"
          accountLabel="Dibayar Dari"
          cashAccounts={cashAccounts}
          lockedAccount={
            !isOwner && shiftCashAccount
              ? {
                  id: shiftCashAccount.id,
                  name: shiftCashAccount.name,
                  code: cashAccounts.find((a) => a.id === shiftCashAccount.id)?.code,
                }
              : null
          }
          initialAmount={bill.balanceDue}
          initialDate={initialDate}
          nextPaymentNo={nextPaymentNo}
          deductionAccounts={deductionAccounts}
          paymentTags={paymentTags}
          disabledReason={
            cashierBlocked
              ? "Shift belum dibuka. Buka shift dulu di Kasir POS untuk membayar tunai dari akun kas shift aktif."
              : null
          }
          onSubmit={handlePay}
        />
      )}

      {/* Riwayat Pembayaran */}
      <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-3">
        <h2 className="font-bold text-slate-900">Riwayat Pembayaran</h2>
        {payments.length === 0 ? (
          <p className="text-sm text-slate-500">Belum ada pembayaran untuk tagihan pembelian ini.</p>
        ) : (
          <>
          <table className="w-full text-sm hidden sm:table">
            <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-2">No. Pembayaran</th>
                <th className="px-4 py-2">Tanggal</th>
                <th className="px-4 py-2">Metode</th>
                <th className="px-4 py-2">Referensi</th>
                <th className="px-4 py-2">Tag</th>
                <th className="px-4 py-2 text-right">Pemotongan</th>
                <th className="px-4 py-2">Attachment</th>
                <th className="px-4 py-2 text-right">Jumlah</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2.5 font-mono text-xs text-blue-700">{p.payment.paymentNo}</td>
                  <td className="px-4 py-2.5 text-slate-600">
                    {new Date(p.payment.paymentDate).toLocaleDateString("id-ID")}
                  </td>
                  <td className="px-4 py-2.5 text-slate-700">{p.payment.method}</td>
                  <td className="px-4 py-2.5 text-slate-600">{p.payment.reference || "-"}</td>
                  <td className="px-4 py-2.5 text-slate-600">{p.payment.tag || "-"}</td>
                  <td className="px-4 py-2.5 text-right text-slate-600">
                    {p.payment.deductionAmount ? money(p.payment.deductionAmount) : "-"}
                  </td>
                  <td className="px-4 py-2.5">
                    {p.payment.attachmentName ? (
                      <a
                        href={`/api/payments/${p.payment.id}/attachment`}
                        className="font-medium text-blue-600 hover:underline"
                      >
                        {p.payment.attachmentName}
                      </a>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold text-emerald-600">
                    {money(p.allocatedAmount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Riwayat pembayaran versi HP: kartu — isi 100% sama dengan tabel desktop. */}
          <div className="sm:hidden divide-y divide-slate-100">
            {payments.map((p) => (
              <div key={p.id} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-mono text-xs text-blue-700">{p.payment.paymentNo}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {new Date(p.payment.paymentDate).toLocaleDateString("id-ID")} · {p.payment.method}
                      {p.payment.reference ? ` · Ref: ${p.payment.reference}` : ""}
                      {p.payment.tag ? ` · Tag: ${p.payment.tag}` : ""}
                      {p.payment.deductionAmount
                        ? ` · Pemotongan: ${money(p.payment.deductionAmount)}`
                        : ""}
                    </div>
                    {p.payment.attachmentName && (
                      <a
                        href={`/api/payments/${p.payment.id}/attachment`}
                        className="mt-0.5 block text-xs font-medium text-blue-600"
                      >
                        {p.payment.attachmentName}
                      </a>
                    )}
                  </div>
                  <div className="font-semibold text-sm text-emerald-600 whitespace-nowrap">
                    {money(p.allocatedAmount)}
                  </div>
                </div>
              </div>
            ))}
          </div>
          </>
        )}
      </div>

      <PantauLog slug="pembelian" id={bill.id} docNo={bill.billNo} transDate={bill.transDate} />
    </div>
    </>
  );
}
