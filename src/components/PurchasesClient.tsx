"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import {
  BarChart3,
  Calendar,
  Check,
  CheckSquare,
  ChevronRight,
  CircleDollarSign,
  Eye,
  FileText,
  Plus,
  Printer,
  Filter,
  MoreVertical,
  Pencil,
  Search,
  SlidersHorizontal,
  Trash2,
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
import { BillFormClient } from "@/components/BillFormClient";
import type { ProductUnitConversion } from "@/lib/channel-settings";

type Option = { id: string; name: string };
type PurchaseProductOption = { id: string; sku: string; name: string; unit: string; buyPrice: number };
type TermOption = { id: string; name: string; days: number };
type TaxOption = { id: string; name: string; rate: number };
type Invoice = {
  id: string;
  billNo: string;
  reference?: string | null;
  tag?: string | null;
  transDate: string;
  dueDate: string;
  status: string;
  grandTotal: number;
  balanceDue: number;
  contact: Option;
  itemCount: number;
};

const fmtNum = (v: number) => Math.round(v || 0).toLocaleString("id-ID");

const STATUS_TABS = [
  { key: "ALL", label: "Semua" },
  { key: "OPEN", label: "Belum Dibayar" },
  { key: "PARTIAL", label: "Dibayar Sebagian" },
  { key: "PAID", label: "Lunas" },
  { key: "OTHER", label: "Lainnya" },
] as const;

function StatusText({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    OPEN: { label: "Belum Dibayar", cls: "text-red-500" },
    PARTIAL: { label: "Dibayar Sebagian", cls: "text-orange-500" },
    PAID: { label: "Lunas", cls: "text-emerald-600" },
    VOID: { label: "Void", cls: "text-slate-400" },
  };
  const m = map[status] || { label: status, cls: "text-slate-600" };
  return <span className={`text-xs font-medium ${m.cls}`}>{m.label}</span>;
}

export function PurchasesClient({
  invoices,
  contacts = [],
  products = [],
  terms = [],
  taxes = [],
  unitConversions = {},
  initialNo = "BILL-0001",
  initialTransDate = new Date().toISOString().slice(0, 10),
  initialDueDate = "",
}: {
  invoices: Invoice[];
  contacts?: Option[];
  products?: PurchaseProductOption[];
  initialTransDate?: string;
  initialDueDate?: string;
  initialNo?: string;
  terms?: TermOption[];
  taxes?: TaxOption[];
  unitConversions?: Record<string, ProductUnitConversion>;
}) {
  const router = useRouter();
  const pathname = usePathname();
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

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkPayOpen, setBulkPayOpen] = useState(false);
  // Referensi stabil: array baru tiap render membuat effect
  // BulkPaymentModal jalan ulang (reset nominal + potensi fetch).
  const bulkSelectedItems = useMemo(
    () =>
      invoices
        .filter((inv) => selectedIds.includes(inv.id))
        .map((inv) => ({
          id: inv.id,
          docNo: inv.billNo,
          contactName: inv.contact?.name || "-",
          status: inv.status,
          balanceDue: inv.balanceDue,
        })),
    [invoices, selectedIds],
  );
  const [deletingSelected, setDeletingSelected] = useState(false);
  const [showAllTotal, setShowAllTotal] = useState(false);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(15);
  const [filterOpen, setFilterOpen] = useState(false);
  const [contactFilter, setContactFilter] = useState("");
  const [bulkMode, setBulkMode] = useState(false);
  const [rowMenuId, setRowMenuId] = useState<string | null>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggered = useRef(false);

  const q = search.trim().toLowerCase();
  const filtered = invoices.filter((inv) => {
    if (statusTab === "OVERDUE") {
      if (!isOverdue(inv.dueDate, inv.balanceDue, inv.status)) return false;
    } else if (statusTab === "OTHER") {
      if (inv.status === "OPEN" || inv.status === "PARTIAL" || inv.status === "PAID") return false;
    } else if (statusTab !== "ALL" && inv.status !== statusTab) return false;
    if (contactFilter && inv.contact?.id !== contactFilter) return false;
    if (
      q &&
      !inv.billNo.toLowerCase().includes(q) &&
      !(inv.reference || "").toLowerCase().includes(q) &&
      !(inv.tag || "").toLowerCase().includes(q) &&
      !(inv.contact?.name || "").toLowerCase().includes(q)
    ) {
      return false;
    }
    const d = inv.transDate.slice(0, 10);
    if (startDate && d < startDate) return false;
    if (endDate && d > endDate) return false;
    return true;
  });

  const contactOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const inv of invoices) if (inv.contact?.id) map.set(inv.contact.id, inv.contact.name);
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [invoices]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const safePage = Math.min(page, totalPages);
  function openCreateForm() {
    router.push("/pembelian/buat");
  }

  const paged = filtered.slice((safePage - 1) * perPage, safePage * perPage);

  const pageBalanceSum = paged.reduce((s, i) => s + i.balanceDue, 0);
  const pageGrandSum = paged.reduce((s, i) => s + i.grandTotal, 0);
  const allBalanceSum = filtered.reduce((s, i) => s + i.balanceDue, 0);
  const allGrandSum = filtered.reduce((s, i) => s + i.grandTotal, 0);

  function toggleAll() {
    if (selectedIds.length === paged.length) setSelectedIds([]);
    else setSelectedIds(paged.map((p) => p.id));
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

  async function deleteSelected() {
    if (deletingSelected || selectedIds.length === 0) return;
    if (!confirm(`Hapus ${selectedIds.length} tagihan pembelian terpilih? Pembayaran akan dibalik ke saldo kas/bank dan stok yang masih tersedia akan dikurangi. Jika stok tidak cukup atau ada data yang tidak aman, seluruh proses dibatalkan.`)) return;
    setDeletingSelected(true);
    try {
      const response = await fetch("/api/purchases/invoices/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Gagal menghapus tagihan pembelian terpilih.");
      setSelectedIds([]);
      router.refresh();
    } catch (error) {
      alert(error instanceof Error ? error.message : "Gagal menghapus tagihan pembelian terpilih.");
    } finally {
      setDeletingSelected(false);
    }
  }

  return (
    <div>
      {/* Mobile View */}
      <div className="block lg:hidden space-y-3 pb-20">
        <div className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1">
          <Link prefetch={false} href="/pembelian" className="rounded-xl px-3 py-2 text-center text-sm font-bold bg-white text-blue-700 shadow-sm">Pembelian</Link>
          <Link prefetch={false} href="/biaya" className="rounded-xl px-3 py-2 text-center text-sm font-bold text-slate-500">Biaya</Link>
        </div>
        {/* Search Bar */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Cari nomor / supplier..."
            className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-2xl text-sm shadow-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
          />
        </div>

        {/* Horizontal Status Pills */}
        <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
          {STATUS_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setStatusTab(t.key);
                setPage(1);
              }}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition ${
                statusTab === t.key
                  ? "bg-blue-600 text-white shadow-xs"
                  : "bg-white text-slate-600 border border-slate-200"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {renderDatePresets()}
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[11px] font-semibold text-slate-500">Dari<input type="date" value={startDate} onChange={(e) => { setStartDate(e.target.value); setPage(1); }} className="mt-0.5 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-800" /></label>
          <label className="text-[11px] font-semibold text-slate-500">Sampai<input type="date" value={endDate} onChange={(e) => { setEndDate(e.target.value); setPage(1); }} className="mt-0.5 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-800" /></label>
        </div>
        {/* Summary Strip */}
        <div className="flex items-center justify-between text-xs text-slate-500 px-1">
          <span>{filtered.length} tagihan</span>
          <span>
            Total: <strong className="text-slate-900">Rp {fmtNum(allGrandSum)}</strong>
          </span>
        </div>

        {/* Mobile Purchase Bill Cards */}
        <div className="space-y-2.5">
          {paged.map((inv) => {
            const isSelected = selectedIds.includes(inv.id);
            const iconBoxCls =
              inv.status === "PAID"
                ? "bg-emerald-50 text-emerald-600"
                : inv.status === "PARTIAL"
                ? "bg-amber-50 text-amber-600"
                : inv.status === "OPEN"
                ? "bg-rose-50 text-rose-500"
                : "bg-slate-100 text-slate-400";
            const badgeCls =
              inv.status === "PAID"
                ? "bg-emerald-50 text-emerald-700"
                : inv.status === "PARTIAL"
                ? "bg-amber-50 text-amber-700"
                : inv.status === "OPEN"
                ? "bg-rose-50 text-rose-600"
                : "bg-slate-100 text-slate-500";
            const amountCls =
              inv.status === "OPEN"
                ? "text-rose-500"
                : inv.status === "PAID"
                ? "text-emerald-600"
                : "text-slate-900";
            const badgeLabel =
              inv.status === "PAID"
                ? "Lunas"
                : inv.status === "PARTIAL"
                ? "Dibayar Sebagian"
                : inv.status === "OPEN"
                ? "Belum Dibayar"
                : inv.status === "VOID"
                ? "Void"
                : inv.status;
            return (
              <Link prefetch={false}
                key={inv.id}
                href={`/pembelian/${inv.id}`}
                onClick={(e) => handleMobileCardClick(e, inv.id)}
                onTouchStart={() => startPress(inv.id)}
                onTouchEnd={cancelPress}
                onTouchMove={cancelPress}
                onMouseDown={() => startPress(inv.id)}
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
                        {inv.contact?.name || "Supplier"}
                      </div>
                      <div className="text-xs text-slate-400 font-medium">{inv.billNo}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <div className="text-right">
                      <div className={`text-sm font-bold ${amountCls}`}>
                        {fmtNum(inv.grandTotal)}
                      </div>
                      {inv.balanceDue > 0 && inv.balanceDue !== inv.grandTotal && (
                        <div className="text-[10px] text-slate-400">
                          Sisa {fmtNum(inv.balanceDue)}
                        </div>
                      )}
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
                    {new Date(inv.transDate).toLocaleDateString("id-ID")}
                  </span>
                  <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${badgeCls}`}>
                    {badgeLabel}
                  </span>
                </div>
              </Link>
            );
          })}
          {paged.length === 0 && (
            <div className="bg-white rounded-2xl border border-slate-100 p-8 text-center text-sm text-slate-400">
              Tidak ada tagihan pembelian.
            </div>
          )}
        </div>

        {/* Mobile Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2 pt-2">
            {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPage(p)}
                className={`w-8 h-8 rounded-full text-xs font-semibold ${
                  p === safePage
                    ? "bg-blue-600 text-white"
                    : "bg-white border border-slate-200 text-slate-600"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        )}

        {/* Mobile FAB */}
        <button
          type="button"
          onClick={openCreateForm}
          aria-label="Buat Pembelian Baru"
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
                <span>{selectedIds.length === paged.length ? "Batal Pilih" : "Pilih Semua"}</span>
              </button>
              <button
                type="button"
                onClick={() => setBulkPayOpen(true)}
                className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition"
              >
                <Check className="w-4 h-4 stroke-[2.5]" />
                <span>Set Lunas</span>
              </button>
              <button
                type="button"
                disabled={deletingSelected}
                onClick={deleteSelected}
                className="flex-1 py-2.5 px-3 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm"
              >
                <Trash2 className="w-4 h-4" />
                <span>{deletingSelected ? "Menghapus…" : "Hapus"}</span>
              </button>
            </div>
          </>
        )}
      </div>

      {/* Desktop View */}
      <div className="hidden lg:block bg-white rounded-xl border border-slate-200 p-5 space-y-4 shadow-xs">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-[32px] font-bold leading-tight text-slate-900">Tagihan Pembelian</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Link prefetch={false}
            href="/laporan"
            className={kledoBtn}
          >
            <BarChart3 className="w-4 h-4 text-slate-500" />
            Laporan
          </Link>
          <PanduanButton
            title="Panduan Tagihan Pembelian"
            steps={["Klik + Tambah untuk mencatat tagihan pembelian dari vendor, isi item, lalu simpan.",
              "Klik nomor tagihan untuk melihat detail dan mengirim pembayaran (Total Dibayar, pemotongan, lampiran).",
              "Tab Lainnya berisi tagihan Void; status Jatuh Tempo ditandai pil merah pada baris.",
              "Centang beberapa baris lalu Ubah Massal untuk Set Lunas atau Hapus terpilih.",
              "Filter menyaring per vendor dan rentang tanggal; Export CSV ada di menu titik tiga.",]}
          />
          <button
            type="button"
            onClick={openCreateForm}
            className={kledoBtnPrimary}
          >
            <Plus className="w-4 h-4" />
            Tambah
          </button>
          <ImportCsvButton kind="tagihan-pembelian" />
          <button
            onClick={() => window.print()}
            className={kledoBtn}
          >
            <Printer className="w-4 h-4 text-slate-500" />
            Print
          </button>
          <OverflowMenu
            onExportCsv={() =>
              exportCsv(
                "pembelian.csv",
                ["Nomor", "Vendor", "Tanggal", "Tgl. Jatuh Tempo", "Status", "Sisa Tagihan", "Total"],
                filtered.map((inv) => [
                  inv.billNo,
                  inv.contact?.name || "",
                  inv.transDate.slice(0, 10),
                  inv.dueDate.slice(0, 10),
                  inv.status,
                  Math.round(inv.balanceDue),
                  Math.round(inv.grandTotal),
                ]),
              )
            }
          />
        </div>
      </div>

      {/* Filter & Date Range */}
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
            {selectedIds.length > 0 ? `${selectedIds.length} tagihan dipilih` : "Daftar Tagihan Pembelian"}
          </span>
          <DocTypePicker value="/pembelian" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-60">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Cari nomor / supplier..."
              className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-lg text-xs"
            />
          </div>
          {renderDatePresets()}
          <div className="flex items-center gap-1.5 border border-slate-300 rounded-lg px-2.5 py-1 text-xs">
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setPage(1);
              }}
              className="outline-none"
            />
            <span className="text-slate-400">→</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setPage(1);
              }}
              className="outline-none"
            />
          </div>
        </div>
      </div>

      {filterOpen && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <label className="text-xs font-semibold text-slate-600">
            Vendor
            <select
              value={contactFilter}
              onChange={(e) => {
                setContactFilter(e.target.value);
                setPage(1);
              }}
              className="mt-1 block h-9 min-w-52 rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-normal text-slate-800"
            >
              <option value="">Semua vendor</option>
              {contactOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Tanggal dari
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setPage(1);
              }}
              className="mt-1 block h-9 rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-normal"
            />
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Tanggal sampai
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setPage(1);
              }}
              className="mt-1 block h-9 rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-normal"
            />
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

      {/* Status Segmented Tabs */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-200">
        <div className="inline-flex rounded-t-lg border border-b-0 border-slate-300 overflow-hidden">
          {STATUS_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setStatusTab(t.key);
                setPage(1);
              }}
              className={`px-3.5 py-2 text-xs font-medium border-r border-slate-200 last:border-r-0 transition whitespace-nowrap ${
                statusTab === t.key
                  ? "bg-blue-50 text-blue-600 font-semibold"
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

      {/* Bulk Action Bar */}
      {(bulkMode || selectedIds.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 py-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setBulkPayOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700 transition"
            >
              <CircleDollarSign className="w-3.5 h-3.5 text-slate-600" />
              Set Lunas
            </button>
            <button
              type="button"
              disabled={deletingSelected}
              onClick={deleteSelected}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-60 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {deletingSelected ? "Menghapus…" : "Hapus terpilih"}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
            >
              <Printer className="w-3.5 h-3.5 text-slate-600" />
              Print
            </button>
            <span className="text-xs font-semibold text-blue-600 ml-1">
              {selectedIds.length > 0
                ? `Tampilkan ${selectedIds.length} baris dipilih`
                : "Centang baris yang akan diubah massal"}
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
        </div>
      )}

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-y border-slate-200 text-left text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-3 py-3 w-10">
                <input
                  type="checkbox"
                  checked={paged.length > 0 && selectedIds.length === paged.length}
                  onChange={toggleAll}
                />
              </th>
              <th className="px-3 py-2.5 w-14">No Urut</th>
              <th className="px-3 py-2.5">Nomor</th>
              <th className="px-3 py-2.5">Vendor</th>
              <th className="px-3 py-2.5">Referensi</th>
              <th className="px-3 py-2.5">Tanggal</th>
              <th className="px-3 py-2.5">Tgl. Jatuh Tempo</th>
              <th className="px-3 py-2.5 w-24 text-right">Kuantitas</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5 text-right">Sisa Tagihan</th>
              <th className="px-3 py-2.5 text-right">Total</th>
              <th className="px-3 py-2.5 w-10" aria-label="Aksi" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {paged.map((inv, idx) => (
              <tr
                key={inv.id}
                onClick={() => router.push(`/pembelian/${inv.id}`)}
                className="hover:bg-blue-50/40 cursor-pointer"
              >
                <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(inv.id)}
                    onChange={() =>
                      setSelectedIds((prev) =>
                        prev.includes(inv.id) ? prev.filter((x) => x !== inv.id) : [...prev, inv.id]
                      )
                    }
                  />
                </td>
                <td className="px-3 py-2.5 text-slate-500">{(safePage - 1) * perPage + idx + 1}</td>
                <td className="px-3 py-2.5 font-mono text-xs font-medium">
                  <Link prefetch={false} href={`/pembelian/${inv.id}`} className="text-blue-600 hover:underline">
                    {inv.billNo}
                  </Link>
                </td>
                <td className="px-3 py-2.5">
                  <div className="font-medium text-slate-800">{inv.contact?.name || "-"}</div>
                  <div className="text-xs text-slate-400">{inv.itemCount} item</div>
                </td>
                <td className="px-3 py-2.5 text-slate-600">{inv.reference || "—"}</td>
                <td className="px-3 py-2.5 text-slate-600">
                  {new Date(inv.transDate).toLocaleDateString("id-ID")}
                </td>
                <td className="px-3 py-2.5 text-slate-600">
                  {new Date(inv.dueDate).toLocaleDateString("id-ID")}
                </td>
                <td className="px-3 py-2.5 text-right text-slate-700">{inv.itemCount}</td>
                <td className="px-3 py-2.5">
                  <StatusPill status={inv.status} overdue={isOverdue(inv.dueDate, inv.balanceDue, inv.status)} />
                </td>
                <td className="px-3 py-2.5 text-right font-medium text-slate-900">
                  {fmtNum(inv.balanceDue)}
                </td>
                <td className="px-3 py-2.5 text-right font-medium text-slate-900">
                  {fmtNum(inv.grandTotal)}
                </td>
                <td className="relative px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    aria-label="Aksi baris"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                    onClick={() => setRowMenuId(rowMenuId === inv.id ? null : inv.id)}
                  >
                    <MoreVertical className="h-4 w-4" />
                  </button>
                  {rowMenuId === inv.id && (
                    <div className="absolute right-2 z-30 mt-1 w-44 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl">
                      <Link prefetch={false} href={`/pembelian/${inv.id}`} className="flex items-center gap-2 px-4 py-2.5 text-[13px] text-slate-700 hover:bg-slate-50">
                        <Eye className="h-4 w-4 text-slate-500" /> Lihat
                      </Link>
                      <Link prefetch={false} href={`/pembelian/${inv.id}/edit`} className="flex items-center gap-2 px-4 py-2.5 text-[13px] text-slate-700 hover:bg-slate-50">
                        <Pencil className="h-4 w-4 text-slate-500" /> Edit
                      </Link>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {paged.length === 0 && (
              <tr>
                <td colSpan={11}>
                  <EmptyList label="Tidak ada data tagihan pembelian" />
                </td>
              </tr>
            )}
          </tbody>
          {paged.length > 0 && (
            <tfoot className="border-t border-slate-200 text-xs font-bold text-slate-900">
              <tr className="border-b border-slate-100">
                <td colSpan={9} className="px-3 py-2.5">
                  Subtotal
                </td>
                <td className="px-3 py-3 text-right">{fmtNum(pageBalanceSum)}</td>
                <td className="px-3 py-3 text-right">{fmtNum(pageGrandSum)}</td>
              </tr>
              <tr>
                <td colSpan={9} className="px-3 py-2.5">
                  Total
                </td>
                <td className="px-3 py-3 text-right">
                  {showAllTotal ? (
                    fmtNum(allBalanceSum)
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowAllTotal(true)}
                      className="inline-flex items-center gap-1 text-blue-600 font-medium hover:underline"
                    >
                      Lihat Total <Eye className="w-3.5 h-3.5" />
                    </button>
                  )}
                </td>
                <td className="px-3 py-3 text-right">
                  {showAllTotal ? (
                    fmtNum(allGrandSum)
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowAllTotal(true)}
                      className="inline-flex items-center gap-1 text-blue-600 font-medium hover:underline"
                    >
                      Lihat Total <Eye className="w-3.5 h-3.5" />
                    </button>
                  )}
                </td>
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
      <BulkPaymentModal
        open={bulkPayOpen}
        onClose={() => setBulkPayOpen(false)}
        onSuccess={() => {
          setBulkPayOpen(false);
          setSelectedIds([]);
          router.refresh();
        }}
        type="PURCHASE_INVOICE"
        selectedItems={bulkSelectedItems}
      />
      </div>
    </div>
  );
}
