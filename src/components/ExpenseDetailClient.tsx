"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CurrencyInput } from "@/components/CurrencyInput";
import {
  LockedShiftCashAccount,
  NoShiftCashNotice,
} from "@/components/ShiftCashAccountField";
import {
  DetailShareOverflow,
  KembaliButton,
  PantauLog,
  metaEntries,
} from "@/components/DetailHeaderActions";
import {
  BuatBiayaButton,
  DetailCard,
  DetailTitle,
  KirimTagihanButton,
  MetaGrid,
  PrintDropdown,
  SortTh,
  SummaryBlock,
  TransaksiCard,
  numFmt,
  type TransaksiPayment,
} from "@/components/DocumentDetailKledo";
import { formatDDMMYYYY, type PantauData } from "@/lib/document-detail-core";
import type { DocumentMeta } from "@/lib/document-meta-core";

type PaymentHistory = TransaksiPayment;

interface ExpenseDetail {
  id: string;
  expenseNo: string;
  reference?: string | null;
  tag?: string | null;
  transDate: string;
  dueDate: string | null;
  status: string;
  grandTotal: number;
  paidAmount: number;
  contact: { id: string; name: string; email?: string | null; phone?: string | null } | null;
  items: Array<{
    id: string;
    accountName: string;
    description: string;
    amount: number;
  }>;
}

const money = (v: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(v || 0);

export function ExpenseDetailClient({
  expense,
  payments,
  cashAccounts,
  initialDate,
  isOwner,
  shiftCashAccount,
  meta,
  pantau,
}: {
  expense: ExpenseDetail;
  payments: PaymentHistory[];
  cashAccounts: Array<{ id: string; name: string; balance: number }>;
  initialDate: string;
  isOwner: boolean;
  // Akun kas shift OPEN milik kasir ini; null = belum buka shift (pembayaran
  // tunai diblokir). Owner tidak memakainya: tetap memilih akun kas manual.
  shiftCashAccount: { id: string; name: string } | null;
  meta?: DocumentMeta | null;
  pantau?: PantauData | null;
}) {
  const router = useRouter();
  const balanceDue = Math.max(0, expense.grandTotal - expense.paidAmount);
  const [ownerCashAccountId, setOwnerCashAccountId] = useState(cashAccounts[0]?.id || "");
  // Kasir tidak memilih akun kas: otomatis akun kas shift aktif.
  const cashAccountId = isOwner ? ownerCashAccountId : shiftCashAccount?.id || "";
  const cashierBlocked = !isOwner && !shiftCashAccount;
  const [paymentDate, setPaymentDate] = useState(initialDate);
  const [amount, setAmount] = useState(String(Math.round(balanceDue)));
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handlePay(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (cashierBlocked) {
      setError("Shift belum dibuka. Buka shift dulu di Kasir POS untuk membayar tunai dari akun kas shift aktif.");
      return;
    }
    if (!cashAccountId) {
      setError("Akun kas pembayaran belum tersedia.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/expenses/${expense.id}/payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cashAccountId, paymentDate, amount: Number(amount) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Gagal mencatat pembayaran.");
        return;
      }
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  async function handleDelete() {
    if (!confirm("Hapus biaya ini? Transaksi dan jurnal pengeluaran akan dibatalkan, dan dana akan kembali ke akun kas/bank asal.")) return;
    const res = await fetch(`/api/expenses/${expense.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert(data.error || "Gagal menghapus biaya.");
      return;
    }
    router.push("/biaya");
    router.refresh();
  }

  const accountNameById = new Map(cashAccounts.map((a) => [a.id, a.name]));
  const metaRows: Array<[string, React.ReactNode]> = [
    [
      "Kontak",
      expense.contact ? (
        <Link key="kontak" prefetch={false} href="/kontak" className="text-blue-600 hover:underline">
          {expense.contact.name}
        </Link>
      ) : (
        "—"
      ),
    ],
    ["Nomor", expense.expenseNo],
    ["Tgl. Transaksi", formatDDMMYYYY(expense.transDate)],
    ["Tgl. Jatuh Tempo", formatDDMMYYYY(expense.dueDate)],
    ...(expense.reference ? [["Referensi", expense.reference] as [string, React.ReactNode]] : []),
    ...(expense.tag ? [["Tag", expense.tag] as [string, React.ReactNode]] : []),
    ...metaEntries("biaya", expense.id, meta, "Penerima"),
  ];

  return (
    <div className="space-y-4 print:hidden">
      <div className="space-y-3">
        <KembaliButton href="/biaya" label="Kembali" />
        <DetailTitle title={`Detil Biaya ${expense.expenseNo}`} />
      </div>

      <DetailCard
        status={expense.status}
        actions={
          <>
            <BuatBiayaButton
              prefill={{
                contactId: expense.contact?.id || null,
                reference: expense.expenseNo,
                tag: expense.tag || "",
                items: expense.items.map((it) => ({
                  description: it.description,
                  amount: Math.round(it.amount),
                })),
              }}
            />
            <DetailShareOverflow
              slug="biaya"
              id={expense.id}
              docNo={expense.expenseNo}
              contactName={expense.contact?.name}
              contactEmail={meta?.email || expense.contact?.email}
              contactPhone={expense.contact?.phone}
              grandTotal={expense.grandTotal}
              status={expense.status}
              editHref={
                expense.paidAmount === 0 && expense.status !== "VOID"
                  ? `/biaya/${expense.id}/edit`
                  : null
              }
              onDelete={handleDelete}
              middleActions={
                <>
                  <PrintDropdown docNo={expense.expenseNo} />
                  <KirimTagihanButton
                    phone={expense.contact?.phone}
                    docNo={expense.expenseNo}
                    contactName={expense.contact?.name}
                    grandTotal={expense.grandTotal}
                    balanceDue={balanceDue}
                    dueDate={expense.dueDate}
                  />
                </>
              }
            />
          </>
        }
      >
        <MetaGrid entries={metaRows} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-[#fafafa]">
              <tr className="border-b border-slate-100">
                <SortTh className="w-[35%]">Akun Biaya</SortTh>
                <SortTh className="w-[45%]">Deskripsi</SortTh>
                <SortTh right className="w-[20%]">Jumlah</SortTh>
              </tr>
            </thead>
            <tbody>
              {expense.items.map((it) => (
                <tr key={it.id} className="border-b border-slate-100">
                  <td className="px-4 py-3.5 font-medium text-blue-600">{it.accountName}</td>
                  <td className="px-4 py-3.5 text-slate-800">{it.description}</td>
                  <td className="px-4 py-3.5 text-right text-slate-900">{numFmt(it.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <SummaryBlock
          grandTotal={expense.grandTotal}
          payments={payments}
          accountNameById={accountNameById}
          balanceDue={balanceDue}
        />
      </DetailCard>

      {expense.status !== "PAID" && balanceDue > 0 && (
        <form onSubmit={handlePay} className="space-y-5 rounded-[10px] border border-slate-200 bg-white p-6">
          <h2 className="border-b border-slate-100 pb-3 text-base font-bold text-slate-900">
            Bayar biaya
          </h2>
          {error && <div className="rounded-lg bg-red-50 p-3 text-xs text-red-700">{error}</div>}
          {cashierBlocked && <NoShiftCashNotice action="membayar biaya ini" />}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                <span className="text-red-500">*</span> Total Dibayar
              </label>
              <CurrencyInput
                value={amount}
                onValueChange={setAmount}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-right text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Nomor</label>
              <input
                disabled
                value="Otomatis (PAY-...)"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                <span className="text-red-500">*</span> Tgl. Pembayaran
              </label>
              <input
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                <span className="text-red-500">*</span> Dibayar Dari
              </label>
              {isOwner ? (
                <select
                  value={ownerCashAccountId}
                  onChange={(e) => setOwnerCashAccountId(e.target.value)}
                  className="w-full rounded-lg border border-blue-400 bg-white px-3 py-2 text-sm"
                >
                  {cashAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({money(a.balance)})
                    </option>
                  ))}
                </select>
              ) : shiftCashAccount ? (
                <LockedShiftCashAccount
                  name={shiftCashAccount.name}
                  balance={cashAccounts.find((a) => a.id === shiftCashAccount.id)?.balance}
                />
              ) : (
                <div className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
                  Belum ada shift aktif
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-col items-end gap-3 border-t border-slate-100 pt-3">
            <div className="flex items-center gap-12 text-sm font-bold text-slate-900">
              <span>Total</span>
              <span>{numFmt(Number(amount) || 0)}</span>
            </div>
            <button
              type="submit"
              disabled={loading || cashierBlocked || !(Number(amount) > 0)}
              className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {loading ? "Menyimpan..." : "+ Tambah Pembayaran"}
            </button>
          </div>
        </form>
      )}

      <TransaksiCard
        payments={payments}
        transactionLabel="Kirim Pembayaran Biaya"
        emptyText="Belum ada pembayaran terpisah untuk biaya ini."
      />

      <PantauLog pantau={pantau} />
    </div>
  );
}
