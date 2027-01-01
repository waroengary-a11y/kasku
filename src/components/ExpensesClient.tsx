"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import {
  BarChart3,
  Calendar,
  CalendarClock,
  Check,
  CheckSquare,
  ChevronRight,
  CircleDollarSign,
  Eye,
  FileText,
  Filter,
  MoreVertical,
  Pencil,
  Plus,
  Printer,
  Receipt,
  Search,
  SlidersHorizontal,
  Wallet,
  X,
} from "lucide-react";
import { BulkPaymentModal } from "@/components/BulkPaymentModal";
import {
  EmptyList,
  ListPagination,
  OverflowMenu,
  PanduanButton,
  StatusPill,
  exportCsv,
  isOverdue,
  jakartaToday,
  kledoBtn,
  kledoBtnPrimary,
} from "@/components/list-chrome";
import { ImportCsvButton } from "@/components/ImportCsvModal";
import { DocTypePicker } from "@/components/DocumentFlowClient";
import { ExpenseFormClient } from "@/components/ExpenseFormClient";

type Option = { id: string; name: string };
type ExpenseAccountOption = { id: string; code: string; name: string };
type CashAccountOption = { id: string; name: string; balance: number };
type ExpenseRow = {
  id: string;
  expenseNo: string;
  reference?: string | null;
  tag?: string | null;
  transDate: string;
  dueDate?: string | null;
  status: string;
  grandTotal: number;
  paidAmount: number;
  contact: Option | null;
};

const money = (v: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(v);

const STATUS_TABS = [
  { key: "ALL", label: "Semua" },
  { key: "OPEN", label: "Belum Dibayar" },
  { key: "PARTIAL", label: "Dibayar Sebagian" },
  { key: "PAID", label: "Lunas" },
  { key: "OTHER", label: "Lainnya" },
] as const;

function expenseStatus(exp: ExpenseRow): string {
  if (exp.status === "PAID") return "PAID";
  if (exp.paidAmount > 0 && exp.paidAmount < exp.grandTotal) return "PARTIAL";
  return exp.status;
}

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

  const [statusTab, setStatusTab] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const datePresets = (() => {
    const today = jakartaToday();
    const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1);
    return [
      { label: "Semua", value: "" },
      { label: "Hari Ini", value: today },
      { label: "Kemarin", value: d.toISOString().slice(0, 10) },
    ];
  })();
  const renderDatePresets = (cls = "") => (
    <div className={`flex gap-1.5 ${cls}`}>
      {datePresets.map((preset) => {
        const active = startDate === preset.value && endDate === preset.value;
        return (
          <button key={preset.label} type="button"
            onClick={() => { setStartDate(preset.value); setEndDate(preset.value); setPage(1); }}
            className={`whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${active ? "border-blue-500 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
            {preset.label}
          </button>
        );
      })}
    </div>
  );

  const [filterOpen, setFilterOpen] = useState(false);
  const [contactFilter, setContactFilter] = useState("");
  const [bulkMode, setBulkMode] = useState(false);
  const [rowMenuId, setRowMenuId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(15);
  const [showAllTotal, setShowAllTotal] = useState(false);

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

  const contactOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of expenses) if (e.contact?.id) map.set(e.contact.id, e.contact.name);
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [expenses]);

  const q = search.trim().toLowerCase();
  const filtered = expenses.filter((exp) => {
    const st = expenseStatus(exp);
    if (statusTab === "OTHER") {
      if (st === "OPEN" || st === "PARTIAL" || st === "PAID") return false;
    } else if (statusTab !== "ALL" && st !== statusTab) return false;
    if (contactFilter && exp.contact?.id !== contactFilter) return false;
    if (q && !exp.expenseNo.toLowerCase().includes(q) && !(exp.reference || "").toLowerCase().includes(q) && !(exp.tag || "").toLowerCase().includes(q) && !(exp.contact?.name || "").toLowerCase().includes(q)) return false;
    const d = exp.transDate.slice(0, 10);
    if (startDate && d < startDate) return false;
    if (endDate && d > endDate) return false;
    return true;
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * perPage, safePage * perPage);
  const balanceOf = (e: ExpenseRow) => Math.max(0, e.grandTotal - e.paidAmount);
  const pageBalanceSum = paged.reduce((sum, e) => sum + balanceOf(e), 0);
  const pageGrandSum = paged.reduce((sum, e) => sum + e.grandTotal, 0);
  const allBalanceSum = filtered.reduce((sum, e) => sum + balanceOf(e), 0);
  const allGrandSum = filtered.reduce((sum, e) => sum + e.grandTotal, 0);

  const thisMonth = jakartaToday().slice(0, 7);
  const monthExpenses = expenses.filter((e) => e.transDate.slice(0, 7) === thisMonth);
  const unpaidExpenses = expenses.filter((e) => balanceOf(e) > 0 && e.status !== "PAID");
  const overdueExpenses = expenses.filter((e) => isOverdue(e.dueDate, balanceOf(e), expenseStatus(e) === "PARTIAL" ? "PARTIAL" : "OPEN"));
  const paidMonthExpenses = monthExpenses.filter((e) => e.status === "PAID");
  const summaryCards = [
    {
      label: "Total Biaya Bulan Ini",
      value: monthExpenses.reduce((sum, e) => sum + e.grandTotal, 0),
      count: monthExpenses.length,
      accent: "border-l-blue-500",
      iconCls: "bg-blue-50 text-blue-600",
      Icon: Receipt,
      tab: "ALL",
    },
    {
      label: "Belum Dibayar",
      value: unpaidExpenses.reduce((sum, e) => sum + balanceOf(e), 0),
      count: unpaidExpenses.length,
      accent: "border-l-rose-500",
      iconCls: "bg-rose-50 text-rose-600",
      Icon: Wallet,
      tab: "OPEN",
    },
    {
      label: "Jatuh Tempo",
      value: overdueExpenses.reduce((sum, e) => sum + balanceOf(e), 0),
      count: overdueExpenses.length,
      accent: "border-l-amber-500",
      iconCls: "bg-amber-50 text-amber-600",
      Icon: CalendarClock,
      tab: "OPEN",
    },
    {
      label: "Lunas Bulan Ini",
      value: paidMonthExpenses.reduce((sum, e) => sum + e.grandTotal, 0),
      count: paidMonthExpenses.length,
      accent: "border-l-emerald-500",
      iconCls: "bg-emerald-50 text-emerald-600",
      Icon: Check,
      tab: "PAID",
    },
  ];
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

        {/* Cari + tab status + rentang tanggal (sama APK) */}
        <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Cari nomor / penerima…" className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none" aria-label="Cari biaya" />
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
          {[["ALL", "Semua"], ["OPEN", "Belum Lunas"], ["PARTIAL", "Sebagian"], ["PAID", "Lunas"]].map(([v, label]) => (
            <button key={v} type="button" onClick={() => { setStatusTab(v); setPage(1); }} className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-bold ${statusTab === v ? "bg-[#1d4ed8] text-white" : "bg-white text-slate-600 border border-slate-200"}`}>{label}</button>
          ))}
        </div>
        {renderDatePresets()}
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[11px] font-semibold text-slate-500">Dari<input type="date" value={startDate} onChange={(e) => { setStartDate(e.target.value); setPage(1); }} className="mt-0.5 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-800" /></label>
          <label className="text-[11px] font-semibold text-slate-500">Sampai<input type="date" value={endDate} onChange={(e) => { setEndDate(e.target.value); setPage(1); }} className="mt-0.5 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-800" /></label>
        </div>
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>Subtotal halaman: <strong className="text-slate-800">{money(pageGrandSum)}</strong></span>
          <span>Sisa: <strong className="text-rose-600">{money(pageBalanceSum)}</strong></span>
        </div>

        <div className="space-y-2.5">
          {paged.map((exp) => {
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
                  <span className="flex items-center gap-2">
                    {balanceOf(exp) > 0 && exp.paidAmount > 0 && <span className="font-semibold text-rose-600">Sisa {money(balanceOf(exp))}</span>}
                    <StatusBadge status={expenseStatus(exp)} />
                  </span>
                </div>
              </Link>
            );
          })}
          {paged.length === 0 && (
            <div className="bg-white rounded-2xl border border-slate-100 p-8 text-center text-sm text-slate-400">
              Belum ada catatan biaya.
            </div>
          )}
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between">
            <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)} className="rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-slate-700 border border-slate-200 disabled:opacity-40">Sebelumnya</button>
            <span className="text-xs text-slate-500">{safePage} / {totalPages}</span>
            <button type="button" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)} className="rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-slate-700 border border-slate-200 disabled:opacity-40">Berikutnya</button>
          </div>
        )}
        <button
          type="button"
          onClick={openCreateForm}
          aria-label="Catat Biaya Baru"
          className={`fixed right-5 w-14 h-14 rounded-full bg-blue-600 text-white shadow-xl shadow-blue-600/30 flex items-center justify-center z-30 active:scale-95 transition-all ${
            selectedIds.length > 0 ? "bottom-40" : "bottom-28"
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
      <div className="hidden lg:block space-y-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h1 className="text-[32px] font-bold leading-tight text-slate-900">Biaya</h1>
            <div className="flex flex-wrap items-center gap-2">
              <Link prefetch={false} href="/laporan" className={kledoBtn}>
                <BarChart3 className="h-4 w-4 text-slate-500" />
                Laporan
              </Link>
              <PanduanButton
                title="Panduan Biaya"
                steps={[
                  "Klik + Tambah untuk mencatat biaya baru, pilih penerima dan akun biaya, lalu simpan.",
                  "Klik nomor biaya untuk melihat detail dan membayar biaya yang belum lunas.",
                  "Kartu ringkasan menampilkan total bulan ini, belum dibayar, jatuh tempo, dan lunas bulan ini.",
                  "Centang beberapa baris lalu Ubah Massal untuk Set Lunas sekaligus.",
                  "Filter menyaring per penerima dan rentang tanggal; Export CSV ada di menu titik tiga.",
                ]}
              />
              <button type="button" onClick={openCreateForm} className={kledoBtnPrimary}>
                <Plus className="h-4 w-4" />
                Tambah
              </button>
              <ImportCsvButton kind="biaya" />
              <button type="button" onClick={() => window.print()} className={kledoBtn}>
                <Printer className="h-4 w-4 text-slate-500" />
                Print
              </button>
              <OverflowMenu
                onExportCsv={() =>
                  exportCsv(
                    "biaya.csv",
                    ["Tanggal", "Nomor", "Penerima", "Status", "Sisa Tagihan", "Total"],
                    filtered.map((exp) => [
                      exp.transDate.slice(0, 10),
                      exp.expenseNo,
                      exp.contact?.name || "",
                      expenseStatus(exp),
                      Math.round(balanceOf(exp)),
                      Math.round(exp.grandTotal),
                    ]),
                  )
                }
              />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-4">
            {summaryCards.map((card) => (
              <div key={card.label} className={`rounded-xl border border-slate-200 border-l-4 ${card.accent} bg-white p-4`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-500">{card.label}</div>
                  <span className={`flex h-9 w-9 items-center justify-center rounded-full ${card.iconCls}`}>
                    <card.Icon className="h-4.5 w-4.5" />
                  </span>
                </div>
                <div className="mt-1 text-xl font-bold text-slate-900">{money(card.value)}</div>
                <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
                  <span>{card.count} biaya</span>
                  <button
                    type="button"
                    className="font-semibold text-blue-600 hover:underline"
                    onClick={() => {
                      setStatusTab(card.tab);
                      setPage(1);
                    }}
                  >
                    Lihat Selengkapnya
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFilterOpen((v) => !v)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-[13px] font-medium ${
                  filterOpen || contactFilter
                    ? "border-blue-500 bg-blue-50 text-blue-700"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <Filter className="h-4 w-4" />
                Filter
              </button>
              <span className="text-xs font-medium text-slate-500">
                {selectedIds.length > 0 ? `${selectedIds.length} biaya dipilih` : "Daftar Biaya"}
              </span>
          <DocTypePicker value="/biaya" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-60">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Cari nomor / penerima..."
                  className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs"
                />
              </div>
              {renderDatePresets()}
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1 text-xs">
                <input type="date" value={startDate} onChange={(e) => { setStartDate(e.target.value); setPage(1); }} className="outline-none" />
                <span className="text-slate-400">→</span>
                <input type="date" value={endDate} onChange={(e) => { setEndDate(e.target.value); setPage(1); }} className="outline-none" />
              </div>
            </div>
          </div>

          {filterOpen && (
            <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <label className="text-xs font-semibold text-slate-600">
                Penerima
                <select
                  value={contactFilter}
                  onChange={(e) => {
                    setContactFilter(e.target.value);
                    setPage(1);
                  }}
                  className="mt-1 block h-9 min-w-52 rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-normal text-slate-800"
                >
                  <option value="">Semua penerima</option>
                  {contactOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className={kledoBtn}
                onClick={() => {
                  setContactFilter("");
                  setStartDate("");
                  setEndDate("");
                  setSearch("");
                  setStatusTab("ALL");
                  setPage(1);
                }}
              >
                Reset Filter
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 border-b border-slate-200">
            <div className="inline-flex overflow-hidden rounded-t-lg border border-b-0 border-slate-300">
              {STATUS_TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setStatusTab(t.key);
                    setPage(1);
                  }}
                  className={`whitespace-nowrap border-r border-slate-200 px-3.5 py-2 text-xs font-medium transition last:border-r-0 ${
                    statusTab === t.key
                      ? "bg-blue-50 font-semibold text-blue-600"
                      : "bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setBulkMode((v) => !v)}
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-3.5 text-[13px] font-medium ${
                bulkMode
                  ? "border-blue-500 bg-blue-50 text-blue-700"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" />
              Ubah Massal
            </button>
          </div>

          {(bulkMode || selectedIds.length > 0) && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setBulkPayOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
              >
                <CircleDollarSign className="h-3.5 w-3.5 text-slate-600" />
                Set Lunas
              </button>
              <span className="ml-1 text-xs font-semibold text-blue-600">
                {selectedIds.length > 0
                  ? `Tampilkan ${selectedIds.length} baris dipilih`
                  : "Centang baris yang akan diubah massal"}
              </span>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                title="Batalkan pilihan"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
                <tr>
                  <th className="w-10 px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={paged.length > 0 && paged.every((e) => selectedIds.includes(e.id))}
                      onChange={() =>
                        setSelectedIds((prev) =>
                          paged.every((e) => prev.includes(e.id))
                            ? prev.filter((id) => !paged.some((e) => e.id === id))
                            : [...new Set([...prev, ...paged.map((e) => e.id)])],
                        )
                      }
                    />
                  </th>
                  <th className="px-3 py-2.5">Tanggal</th>
                  <th className="px-3 py-2.5">Nomor</th>
                  <th className="px-3 py-2.5">Referensi</th>
                  <th className="px-3 py-2.5">Penerima</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Sisa Tagihan</th>
                  <th className="px-3 py-2.5 text-right">Total</th>
                  <th className="w-10 px-3 py-2.5" aria-label="Aksi" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paged.map((exp) => {
                  const balanceDue = balanceOf(exp);
                  const st = expenseStatus(exp);
                  return (
                    <tr key={exp.id} onClick={() => router.push(`/biaya/${exp.id}`)} className="cursor-pointer hover:bg-blue-50/40">
                      <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(exp.id)}
                          onChange={() => toggleItem(exp.id)}
                        />
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {new Date(exp.transDate).toLocaleDateString("id-ID")}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs font-medium">
                        <Link prefetch={false} href={`/biaya/${exp.id}`} className="text-blue-600 hover:underline">
                          {exp.expenseNo}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{exp.reference || "—"}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-800">{exp.contact?.name || "Pengeluaran Umum"}</div>
                        <div className="text-xs text-slate-400">
                          {exp.dueDate ? `Jatuh tempo ${new Date(exp.dueDate).toLocaleDateString("id-ID")}` : "Tanpa jatuh tempo"}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusPill status={st} overdue={isOverdue(exp.dueDate, balanceDue, st === "PARTIAL" ? "PARTIAL" : "OPEN")} />
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium text-slate-900">{money(balanceDue)}</td>
                      <td className="px-3 py-2.5 text-right font-medium text-slate-900">{money(exp.grandTotal)}</td>
                      <td className="relative px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          aria-label="Aksi baris"
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                          onClick={() => setRowMenuId(rowMenuId === exp.id ? null : exp.id)}
                        >
                          <MoreVertical className="h-4 w-4" />
                        </button>
                        {rowMenuId === exp.id && (
                          <div className="absolute right-2 z-30 mt-1 w-44 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl">
                            <Link prefetch={false} href={`/biaya/${exp.id}`} className="flex items-center gap-2 px-4 py-2.5 text-[13px] text-slate-700 hover:bg-slate-50">
                              <Eye className="h-4 w-4 text-slate-500" /> Lihat
                            </Link>
                            <Link prefetch={false} href={`/biaya/${exp.id}/edit`} className="flex items-center gap-2 px-4 py-2.5 text-[13px] text-slate-700 hover:bg-slate-50">
                              <Pencil className="h-4 w-4 text-slate-500" /> Edit
                            </Link>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {paged.length === 0 && (
                  <tr>
                    <td colSpan={9}>
                      <EmptyList label="Tidak ada data biaya" />
                    </td>
                  </tr>
                )}
              </tbody>
              {paged.length > 0 && (
                <tfoot className="border-t border-slate-200 text-xs font-bold text-slate-900">
                  <tr className="border-b border-slate-100">
                    <td colSpan={6} className="px-3 py-2.5">Subtotal</td>
                    <td className="px-3 py-2.5 text-right">{money(pageBalanceSum)}</td>
                    <td className="px-3 py-2.5 text-right">{money(pageGrandSum)}</td>
                    <td />
                  </tr>
                  <tr>
                    <td colSpan={6} className="px-3 py-2.5">Total</td>
                    <td className="px-3 py-2.5 text-right">
                      {showAllTotal ? money(allBalanceSum) : (
                        <button type="button" onClick={() => setShowAllTotal(true)} className="font-medium text-blue-600 hover:underline">
                          Lihat Total
                        </button>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {showAllTotal ? money(allGrandSum) : (
                        <button type="button" onClick={() => setShowAllTotal(true)} className="font-medium text-blue-600 hover:underline">
                          Lihat Total
                        </button>
                      )}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          <ListPagination
            page={safePage}
            totalPages={totalPages}
            total={filtered.length}
            perPage={perPage}
            onPage={setPage}
            onPerPage={(n) => {
              setPerPage(n);
              setPage(1);
            }}
          />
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
