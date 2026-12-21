"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import {
  Calendar,
  Check,
  CheckSquare,
  ChevronRight,
  CircleDollarSign,
  FileText,
  Plus,
  X,
} from "lucide-react";
import { BulkPaymentModal } from "@/components/BulkPaymentModal";
import { ExpenseFormClient } from "@/components/ExpenseFormClient";

type Option = { id: string; name: string };
type ExpenseAccountOption = { id: string; code: string; name: string };
type CashAccountOption = { id: string; name: string; balance: number };
type ExpenseRow = {
  id: string;
  expenseNo: string;
  transDate: string;
  status: string;
  grandTotal: number;
  paidAmount: number;
  contact: Option | null;
};

const money = (v: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(v);

function StatusBadge({ status }: { status: string }) {
  const colors: Record<string, string> = {
    OPEN: "bg-blue-100 text-blue-800",
    PAID: "bg-green-100 text-green-800",
  };
  const labels: Record<string, string> = {
    OPEN: "Belum Lunas",
    PAID: "Lunas",
  };
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${colors[status] || "bg-slate-100"}`}>
      {labels[status] || status}
    </span>
  );
}

export function ExpensesClient({
  expenses,
  contacts = [],
  expenseAccounts = [],
  cashAccounts = [],
  initialDate = new Date().toISOString().slice(0, 10),
  initialDueDate = "",
  initialNo = "EXP-0001",
}: {
  expenses: ExpenseRow[];
  contacts?: Option[];
  expenseAccounts?: ExpenseAccountOption[];
  cashAccounts?: CashAccountOption[];
  initialDate?: string;
  initialDueDate?: string;
  initialNo?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkPayOpen, setBulkPayOpen] = useState(false);
  // Referensi stabil: array baru tiap render membuat effect
  // BulkPaymentModal jalan ulang (reset nominal + potensi fetch).
  const bulkSelectedItems = useMemo(
    () =>
      expenses
        .filter((exp) => selectedIds.includes(exp.id))
        .map((exp) => ({
          id: exp.id,
          docNo: exp.expenseNo,
          contactName: exp.contact?.name || "Tanpa Kontak",
          status: exp.status,
          balanceDue: Math.max(0, exp.grandTotal - exp.paidAmount),
        })),
    [expenses, selectedIds],
  );

  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggered = useRef(false);

  function toggleAll() {
    if (selectedIds.length === expenses.length) setSelectedIds([]);
    else setSelectedIds(expenses.map((e) => e.id));
  }

  function toggleItem(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function startPress(id: string) {
    longPressTriggered.current = false;
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = setTimeout(() => {
      longPressTriggered.current = true;
      setSelectedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      if (typeof navigator !== "undefined" && navigator.vibrate) {
        navigator.vibrate(25);
      }
    }, 420);
  }

  function cancelPress() {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }

  function handleMobileCardClick(e: React.MouseEvent, id: string) {
    if (longPressTriggered.current) {
      e.preventDefault();
      longPressTriggered.current = false;
      return;
    }
    if (selectedIds.length > 0) {
      e.preventDefault();
      toggleItem(id);
    }
  }

  const openTotal = expenses
    .filter((e) => e.status !== "PAID")
    .reduce((s, e) => s + Math.max(0, e.grandTotal - e.paidAmount), 0);
  const paidTotal = expenses.reduce((s, e) => s + e.paidAmount, 0);
  function openCreateForm() {
    router.push("/biaya/buat");
  }

  return (
    <div>
      {/* Mobile View */}
      <div className="block lg:hidden space-y-3 pb-20">
        <div className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1">
          <Link prefetch={false} href="/pembelian" className="rounded-xl px-3 py-2 text-center text-sm font-bold text-slate-500">Pembelian</Link>
          <Link prefetch={false} href="/biaya" className="rounded-xl px-3 py-2 text-center text-sm font-bold bg-white text-blue-700 shadow-sm">Biaya</Link>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="bg-white p-3.5 rounded-2xl border border-slate-100 shadow-xs">
            <div className="text-[11px] font-semibold text-slate-400 uppercase">Utang Biaya</div>
            <div className="mt-1 text-sm font-bold text-rose-600">{money(openTotal)}</div>
          </div>
          <div className="bg-white p-3.5 rounded-2xl border border-slate-100 shadow-xs">
            <div className="text-[11px] font-semibold text-slate-400 uppercase">Total Dibayar</div>
            <div className="mt-1 text-sm font-bold text-emerald-600">{money(paidTotal)}</div>
          </div>
        </div>

        <div className="space-y-2.5">
          {expenses.map((exp) => {
            const isSelected = selectedIds.includes(exp.id);
            const iconBoxCls =
              exp.status === "PAID"
                ? "bg-emerald-50 text-emerald-600"
                : "bg-rose-50 text-rose-500";
            const amountCls =
              exp.status === "PAID" ? "text-emerald-600" : "text-rose-500";
            return (
              <Link prefetch={false}
                key={exp.id}
                href={`/biaya/${exp.id}`}
                onClick={(e) => handleMobileCardClick(e, exp.id)}
                onTouchStart={() => startPress(exp.id)}
                onTouchEnd={cancelPress}
                onTouchMove={cancelPress}
                onMouseDown={() => startPress(exp.id)}
                onMouseUp={cancelPress}
                onMouseLeave={cancelPress}
                onContextMenu={(e) => e.preventDefault()}
                className={`block bg-white rounded-2xl border p-4 shadow-xs select-none transition ${
                  isSelected
                    ? "border-emerald-400 ring-2 ring-emerald-500/20"
                    : "border-slate-100 active:scale-[0.99]"
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${iconBoxCls}`}
                    >
                      <FileText className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 truncate">
                        {exp.contact?.name || "Pengeluaran Umum"}
                      </div>
                      <div className="text-xs text-slate-400 font-medium">{exp.expenseNo}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <div className={`text-sm font-bold ${amountCls}`}>
                      {money(exp.grandTotal)}
                    </div>
                    {isSelected ? (
                      <div className="w-6 h-6 rounded-full border-2 border-emerald-500 bg-emerald-50 text-emerald-600 flex items-center justify-center">
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </div>
                    ) : (
                      <div className="w-6 h-6 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center">
                        <ChevronRight className="w-3.5 h-3.5" />
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-400 pt-2.5 mt-2.5 border-t border-slate-100">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5" />
                    {new Date(exp.transDate).toLocaleDateString("id-ID")}
                  </span>
                  <StatusBadge status={exp.status} />
                </div>
              </Link>
            );
          })}
          {expenses.length === 0 && (
            <div className="bg-white rounded-2xl border border-slate-100 p-8 text-center text-sm text-slate-400">
              Belum ada catatan biaya.
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={openCreateForm}
          aria-label="Catat Biaya Baru"
          className={`fixed right-5 w-14 h-14 rounded-full bg-blue-600 text-white shadow-xl shadow-blue-600/30 flex items-center justify-center z-30 active:scale-95 transition-all ${
            selectedIds.length > 0 ? "bottom-24" : "bottom-6"
          }`}
        >
          <Plus className="w-6 h-6" />
        </button>

        {/* Mobile Multi-Select Bulk Action Bar */}
        {selectedIds.length > 0 && (
          <>
            <div className="fixed bottom-[76px] left-1/2 -translate-x-1/2 z-40">
              <div className="inline-flex items-center gap-2 bg-slate-900 text-white text-xs font-semibold px-3.5 py-1.5 rounded-full shadow-lg">
                <span>{selectedIds.length} dipilih</span>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-slate-300 hover:text-white"
                  aria-label="Batalkan pilihan"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 px-4 py-3 flex items-center gap-3 z-40 shadow-[0_-4px_20px_rgba(0,0,0,0.06)]">
              <button
                type="button"
                onClick={toggleAll}
                className="flex-1 py-2.5 px-3 rounded-xl border border-blue-600 text-blue-600 font-semibold text-sm flex items-center justify-center gap-2 active:scale-[0.98] transition"
              >
                <CheckSquare className="w-4 h-4" />
                <span>{selectedIds.length === expenses.length ? "Batal Pilih" : "Pilih Semua"}</span>
              </button>
              <button
                type="button"
                onClick={() => setBulkPayOpen(true)}
                className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition"
              >
                <Check className="w-4 h-4 stroke-[2.5]" />
                <span>Set Lunas</span>
              </button>
            </div>
          </>
        )}
      </div>

      {/* Desktop View */}
      <div className="hidden lg:block space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Biaya / Pengeluaran</h1>
          <p className="text-sm text-slate-500">
            Catat biaya operasional, kasbon, edit/hapus, dan pantau riwayat pembayarannya.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateForm}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        >
          <Plus className="w-4 h-4" />
          Catat Biaya
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-xl border border-slate-200">
          <div className="text-xs font-medium text-slate-500 uppercase">Utang Biaya</div>
          <div className="mt-1 text-xl font-bold text-red-600">{money(openTotal)}</div>
        </div>
        <div className="bg-white p-5 rounded-xl border border-slate-200">
          <div className="text-xs font-medium text-slate-500 uppercase">Total Dibayar</div>
          <div className="mt-1 text-xl font-bold text-emerald-600">{money(paidTotal)}</div>
        </div>
        <div className="bg-white p-5 rounded-xl border border-slate-200">
          <div className="text-xs font-medium text-slate-500 uppercase">Jumlah Biaya</div>
          <div className="mt-1 text-xl font-bold text-slate-900">{expenses.length}</div>
        </div>
      </div>

      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setBulkPayOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700 transition"
          >
            <CircleDollarSign className="w-3.5 h-3.5 text-slate-600" />
            Set Lunas
          </button>
          <span className="text-xs font-semibold text-blue-600 ml-1">
            Tampilkan {selectedIds.length} baris dipilih
          </span>
          <button
            type="button"
            onClick={() => setSelectedIds([])}
            className="p-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            title="Batalkan pilihan"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-500 uppercase">
            <tr>
              <th className="px-3 py-3 w-10">
                <input
                  type="checkbox"
                  checked={expenses.length > 0 && selectedIds.length === expenses.length}
                  onChange={toggleAll}
                />
              </th>
              <th className="px-4 py-3">No.</th>
              <th className="px-4 py-3">Kontak</th>
              <th className="px-4 py-3">Tanggal</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Total</th>
              <th className="px-4 py-3 text-right">Sisa</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {expenses.map((exp) => {
              const balanceDue = Math.max(0, exp.grandTotal - exp.paidAmount);
              return (
                <tr
                  key={exp.id}
                  onClick={() => router.push(`/biaya/${exp.id}`)}
                  className="hover:bg-blue-50/40 cursor-pointer"
                >
                  <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(exp.id)}
                      onChange={() =>
                        setSelectedIds((prev) =>
                          prev.includes(exp.id) ? prev.filter((x) => x !== exp.id) : [...prev, exp.id]
                        )
                      }
                    />
                  </td>
                  <td className="px-4 py-3 font-mono text-xs font-medium">
                    <Link prefetch={false} href={`/biaya/${exp.id}`} className="text-blue-600 hover:underline">
                      {exp.expenseNo}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-slate-900">{exp.contact?.name || "—"}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {new Date(exp.transDate).toLocaleDateString("id-ID")}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={exp.status} />
                  </td>
                  <td className="px-4 py-3 text-right font-medium">{money(exp.grandTotal)}</td>
                  <td className="px-4 py-3 text-right font-semibold text-blue-700">
                    {money(balanceDue)}
                  </td>
                </tr>
              );
            })}
            {expenses.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  Belum ada pencatatan biaya.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <BulkPaymentModal
        open={bulkPayOpen}
        onClose={() => setBulkPayOpen(false)}
        onSuccess={() => {
          setBulkPayOpen(false);
          setSelectedIds([]);
          router.refresh();
        }}
        type="EXPENSE"
        selectedItems={bulkSelectedItems}
      />
      </div>
    </div>
  );
}
