"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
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
  kledoBtn,
  kledoBtnPrimary,
} from "@/components/list-chrome";
import { ImportCsvButton } from "@/components/ImportCsvModal";
import { DocTypePicker } from "@/components/DocumentFlowClient";
import {
  SALES_DATE_PRESETS,
  defaultSalesDateRange,
  formatSalesRangeLabel,
  isWithinSalesRange,
  jakartaDateOnlyOfIso,
  salesPresetRange,
  salesRangeQuery,
  type SalesDatePreset,
  type SalesDateRange,
  type SalesGroupsResult,
} from "@/lib/sales-groups-core";
import { InvoiceFormClient } from "@/components/InvoiceFormClient";
import { VoidTransactionButton } from "@/components/VoidTransactionButton";
import { markBootstrapCacheDirty } from "@/lib/pages-bootstrap-cache";

type Option = { id: string; name: string };
type SalesProductOption = { id: string; sku: string; barcode: string | null; name: string; unit: string; sellPrice: number };
type TermOption = { id: string; name: string; days: number };
type TaxOption = { id: string; name: string; rate: number };
type Invoice = {
  id: string;
  invoiceNo: string;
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
  { key: "OVERDUE", label: "Jatuh Tempo" },
  { key: "OTHER", label: "Lainnya" },
] as const;

function StatusText({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    OPEN: { label: "Belum Dibayar", cls: "text-red-500" },
    PARTIAL: { label: "Dibayar Sebagian", cls: "text-orange-500" },
    PAID: { label: "Lunas", cls: "text-emerald-600" },
    VOID: { label: "Void", cls: "text-slate-400" },
    DRAFT: { label: "Draf", cls: "text-slate-500" },
  };
  const m = map[status] || { label: status, cls: "text-slate-600" };
  return <span className={`text-xs font-medium ${m.cls}`}>{m.label}</span>;
}

interface SalesGroupDetailRow {
  id: string;
  invoiceId: string | null;
  transactionNo: string;
  invoiceNo: string | null;
  transDate: string;
  grandTotal: number;
  paymentMethod: string;
  cashierName: string | null;
  cashierId?: string | null;
  shiftId?: string | null;
  contactName: string;
  status: string | null;
  balanceDue: number | null;
}

export function SalesClient({
  invoices,
  initialSalesGroups,
  viewer,
  contacts = [],
  products = [],
  terms = [],
  taxes = [],
  initialNo = "INV-0001",
  initialTransDate = new Date().toISOString().slice(0, 10),
  initialDueDate = "",
}: {
  invoices: Invoice[];
  initialSalesGroups?: SalesGroupsResult;
  viewer?: { userId: string; isOwner: boolean; activeShiftId: string | null };
  contacts?: Option[];
  products?: SalesProductOption[];
  warehouses?: unknown[];
  initialTransDate?: string;
  initialDueDate?: string;
  initialNo?: string;
  terms?: TermOption[];
  taxes?: TaxOption[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [statusTab, setStatusTab] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  // SATU rentang tanggal pola Kledo menggerakkan daftar tagihan, grup
  // channel + rincian, total/subtotal, kartu ringkasan, ekspor CSV.
  // Bawaan 1 tahun terakhir; initial dari server/bootstrap bila ada
  // (cache lama tanpa from/to dianggap belum ada, dimuat ulang).
  const hasInitialRange = Boolean(initialSalesGroups && "from" in initialSalesGroups);
  const [dateRange, setDateRange] = useState<SalesDateRange>(() =>
    hasInitialRange
      ? { from: initialSalesGroups!.from, to: initialSalesGroups!.to }
      : defaultSalesDateRange(),
  );
  const [datePreset, setDatePreset] = useState<SalesDatePreset>("lastYear");
  const [rangeOpen, setRangeOpen] = useState<"mobile" | "desktop" | null>(null);
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const [rangeError, setRangeError] = useState("");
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
          docNo: inv.invoiceNo,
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
      !inv.invoiceNo.toLowerCase().includes(q) &&
      !(inv.reference || "").toLowerCase().includes(q) &&
      !(inv.tag || "").toLowerCase().includes(q) &&
      !(inv.contact?.name || "").toLowerCase().includes(q)
    ) {
      return false;
    }
    if (!isWithinSalesRange(jakartaDateOnlyOfIso(inv.transDate), dateRange)) return false;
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
    router.push("/penjualan/buat");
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
    if (!confirm(`Hapus ${selectedIds.length} tagihan penjualan terpilih? Pembayaran akan dibalik ke saldo kas/bank dan stok dikembalikan. Jika ada data yang tidak aman, seluruh proses dibatalkan.`)) return;
    setDeletingSelected(true);
    try {
      const response = await fetch("/api/sales/invoices/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Gagal menghapus tagihan terpilih.");
      setSelectedIds([]);
      router.refresh();
    } catch (error) {
      alert(error instanceof Error ? error.message : "Gagal menghapus tagihan terpilih.");
    } finally {
      setDeletingSelected(false);
    }
  }

  // Kumpulan per channel dalam rentang terpilih (konsep user 25 Des
  // 2026): grup Offline/GoFood/GrabFood/ShopeeFood + Tagihan Manual.
  const [salesGroups, setSalesGroups] = useState<SalesGroupsResult | null>(
    hasInitialRange ? initialSalesGroups! : null,
  );
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [groupsError, setGroupsError] = useState("");
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [groupRows, setGroupRows] = useState<SalesGroupDetailRow[]>([]);
  const [groupCursor, setGroupCursor] = useState<string | null>(null);
  const [groupDetailLoading, setGroupDetailLoading] = useState(false);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<string | null>(null);
  const paymentMethods = useMemo(() => {
    const methods = new Set<string>();
    for (const group of salesGroups?.groups ?? []) for (const m of group.methods) methods.add(m.method);
    return [...methods].sort((a, b) => a.localeCompare(b, "id"));
  }, [salesGroups]);
  const visibleSalesGroups = (salesGroups?.groups ?? []).filter(
    (g) => !selectedPaymentMethod || g.methods.some((m) => m.method === selectedPaymentMethod),
  );
  const paymentMethodSummary = (() => {
    if (!selectedPaymentMethod) return { count: salesGroups?.grandCount ?? 0, total: salesGroups?.grandTotal ?? 0 };
    let count = 0; let total = 0;
    for (const g of salesGroups?.groups ?? []) {
      const m = g.methods.find((item) => item.method === selectedPaymentMethod);
      if (m) { count += m.count; total += m.total; }
    }
    return { count, total };
  })();
  const visibleGroupRows = selectedPaymentMethod
    ? groupRows.filter((row) => row.paymentMethod.split(" + ").includes(selectedPaymentMethod))
    : groupRows;

  async function loadSalesGroups(range: SalesDateRange) {
    setGroupsLoading(true);
    setGroupsError("");
    setOpenGroup(null);
    setGroupRows([]);
    setGroupCursor(null);
    try {
      const res = await fetch(`/api/sales/groups?${salesRangeQuery(range)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal mengambil kumpulan penjualan.");
      setSalesGroups(data as SalesGroupsResult);
    } catch (e) {
      setGroupsError(e instanceof Error ? e.message : "Gagal mengambil kumpulan penjualan.");
    } finally {
      setGroupsLoading(false);
    }
  }

  // Cache bootstrap lama bisa tidak membawa initialSalesGroups; tanpa
  // pengambilan ini seksi grup tampil kosong di Pages mobile. Satu
  // request agregat saja, hanya bila data awal memang tidak ada.
  const groupsAutoLoaded = useRef(false);
  useEffect(() => {
    if (hasInitialRange || groupsAutoLoaded.current) return;
    groupsAutoLoaded.current = true;
    void loadSalesGroups(dateRange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function toggleGroup(channelId: string) {
    if (openGroup === channelId) {
      setOpenGroup(null);
      return;
    }
    setOpenGroup(channelId);
    setGroupRows([]);
    setGroupCursor(null);
    setGroupDetailLoading(true);
    setGroupsError("");
    try {
      const res = await fetch(
        `/api/sales/groups?${salesRangeQuery(dateRange)}&channel=${channelId}`,
        { cache: "no-store" },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal mengambil rincian transaksi.");
      setGroupRows(data.rows ?? []);
      setGroupCursor(data.nextCursor ?? null);
    } catch (e) {
      setGroupsError(e instanceof Error ? e.message : "Gagal mengambil rincian transaksi.");
    } finally {
      setGroupDetailLoading(false);
    }
  }

  async function loadMoreGroupRows() {
    if (!openGroup || !groupCursor || groupDetailLoading) return;
    setGroupDetailLoading(true);
    try {
      const res = await fetch(
        `/api/sales/groups?${salesRangeQuery(dateRange)}&channel=${openGroup}&cursor=${encodeURIComponent(groupCursor)}`,
        { cache: "no-store" },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal mengambil rincian transaksi.");
      setGroupRows((prev) => [...prev, ...(data.rows ?? [])]);
      setGroupCursor(data.nextCursor ?? null);
    } catch (e) {
      setGroupsError(e instanceof Error ? e.message : "Gagal mengambil rincian transaksi.");
    } finally {
      setGroupDetailLoading(false);
    }
  }

  async function refreshGroupsAfterVoid() {
    markBootstrapCacheDirty();
    const channel = openGroup;
    await loadSalesGroups(dateRange);
    if (channel) {
      setOpenGroup(channel);
      setGroupDetailLoading(true);
      try {
        const res = await fetch(
          `/api/sales/groups?${salesRangeQuery(dateRange)}&channel=${channel}`,
          { cache: "no-store" },
        );
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          setGroupRows(data.rows ?? []);
          setGroupCursor(data.nextCursor ?? null);
        }
      } finally {
        setGroupDetailLoading(false);
      }
    }
    router.refresh();
  }

  function applyRange(range: SalesDateRange, preset: SalesDatePreset) {
    setDateRange(range);
    setDatePreset(preset);
    setRangeOpen(null);
    setRangeError("");
    setPage(1);
    void loadSalesGroups(range);
  }

  function openRangePicker(which: "mobile" | "desktop") {
    setDraftFrom(dateRange.from ?? "");
    setDraftTo(dateRange.to ?? "");
    setRangeError("");
    setRangeOpen((v) => (v === which ? null : which));
  }

  function applyDraftRange() {
    if (draftFrom && draftTo && draftFrom > draftTo) {
      setRangeError("Tanggal dari tidak boleh sesudah tanggal sampai.");
      return;
    }
    applyRange({ from: draftFrom || null, to: draftTo || null }, "custom");
  }

  // Kotak rentang gaya Kledo: [DD/MM/YYYY → DD/MM/YYYY ikon kalender],
  // ketuk membuka popover preset + Dari/Sampai + Terapkan/Reset.
  function renderRangeControl(which: "mobile" | "desktop", boxClass: string) {
    return (
      <div className="relative">
        <button
          type="button"
          aria-label="Rentang tanggal penjualan"
          aria-expanded={rangeOpen === which}
          onClick={() => openRangePicker(which)}
          className={`inline-flex items-center justify-between gap-2 border border-slate-300 bg-white px-3 text-[13px] font-medium text-slate-800 shadow-xs hover:bg-slate-50 ${boxClass}`}
        >
          <span className="whitespace-nowrap">{formatSalesRangeLabel(dateRange)}</span>
          <Calendar className="h-4 w-4 shrink-0 text-slate-500" />
        </button>
        {rangeOpen === which && (
          <div
            className={`absolute z-40 mt-2 w-[min(320px,90vw)] rounded-xl border border-slate-200 bg-white p-3 shadow-xl ${
              which === "desktop" ? "right-0" : "left-0"
            }`}
          >
            <div className="grid grid-cols-2 gap-1.5">
              {SALES_DATE_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => applyRange(salesPresetRange(preset.key), preset.key)}
                  className={`rounded-lg border px-2.5 py-2 text-left text-xs font-semibold transition ${
                    datePreset === preset.key
                      ? "border-blue-500 bg-blue-50 text-blue-700"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <label className="text-xs font-semibold text-slate-600">
                Dari
                <input
                  type="date"
                  aria-label="Dari tanggal"
                  value={draftFrom}
                  onChange={(e) => { setDraftFrom(e.target.value); setRangeError(""); }}
                  className="mt-1 block h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-[13px] font-normal text-slate-800"
                />
              </label>
              <label className="text-xs font-semibold text-slate-600">
                Sampai
                <input
                  type="date"
                  aria-label="Sampai tanggal"
                  value={draftTo}
                  onChange={(e) => { setDraftTo(e.target.value); setRangeError(""); }}
                  className="mt-1 block h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-[13px] font-normal text-slate-800"
                />
              </label>
            </div>
            {rangeError && (
              <p className="mt-2 text-xs font-semibold text-rose-600">{rangeError}</p>
            )}
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={applyDraftRange}
                className="flex-1 rounded-lg bg-blue-600 px-3 py-2 text-[13px] font-bold text-white hover:bg-blue-700"
              >
                Terapkan
              </button>
              <button
                type="button"
                onClick={() => applyRange(defaultSalesDateRange(), "lastYear")}
                className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13px] font-bold text-slate-700 hover:bg-slate-50"
              >
                Reset
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      {/* Kumpulan per channel dalam rentang terpilih */}
      <section className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-extrabold text-slate-900">Penjualan per Channel</h2>
          <span className="text-xs font-bold text-slate-600">
            {formatSalesRangeLabel(dateRange)}
          </span>
          {salesGroups && (
            <span className="text-xs font-semibold text-slate-500">
              Total {paymentMethodSummary.count} transaksi · Rp {fmtNum(paymentMethodSummary.total)}
            </span>
          )}
          {groupsLoading && <span className="text-xs font-semibold text-blue-600">Memperbarui…</span>}
        </div>
        {groupsError && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
            <span>{groupsError}</span>
            <button
              type="button"
              onClick={() => void loadSalesGroups(dateRange)}
              className="shrink-0 rounded-lg bg-white px-2 py-1 font-bold text-rose-700"
            >
              Coba Lagi
            </button>
          </div>
        )}
        {paymentMethods.length > 0 && (
          <div className="mt-3">
            <div className="mb-1.5 text-xs font-semibold text-slate-500">Metode pembayaran</div>
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {[null, ...paymentMethods].map((method) => {
                const active = selectedPaymentMethod === method;
                return (
                  <button key={method ?? "all-methods"} type="button"
                    onClick={() => { setSelectedPaymentMethod(method); setOpenGroup(null); setGroupRows([]); setGroupCursor(null); }}
                    className={`whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${active ? "border-blue-500 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
                    {method ?? "Semua"}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
          {!salesGroups &&
            ["Offline", "GoFood", "GrabFood", "ShopeeFood", "Tagihan Manual"].map((label) => (
              <div key={label} className="rounded-2xl border border-slate-200 bg-white p-3">
                <div className="text-sm font-extrabold text-slate-900">{label}</div>
                <div className="mt-2 h-6 w-24 animate-pulse rounded bg-slate-100" />
                <div className="mt-1 text-xs font-semibold text-slate-400">
                  {groupsError ? "Gagal memuat" : "Memuat…"}
                </div>
              </div>
            ))}
          {visibleSalesGroups.map((g) => {
            const chosenMethod = selectedPaymentMethod ? g.methods.find((m) => m.method === selectedPaymentMethod) : null;
            const shownTotal = chosenMethod?.total ?? g.total;
            const shownCount = chosenMethod?.count ?? g.count;
            const shownMethods = selectedPaymentMethod ? g.methods.filter((m) => m.method === selectedPaymentMethod) : g.methods;
            return (
            <button
              key={g.channelId}
              type="button"
              onClick={() => void toggleGroup(g.channelId)}
              className={`rounded-2xl border p-3 text-left transition ${
                openGroup === g.channelId
                  ? "border-blue-500 bg-blue-50"
                  : "border-slate-200 bg-white hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-extrabold text-slate-900">{g.label}</span>
                <ChevronRight className={`h-4 w-4 text-slate-400 transition ${openGroup === g.channelId ? "rotate-90" : ""}`} />
              </div>
              <div className="mt-1 text-lg font-extrabold text-slate-900">Rp {fmtNum(shownTotal)}</div>
              <div className="text-xs font-semibold text-slate-500">{shownCount} transaksi</div>
              {shownMethods.length > 0 && (
                <div className="mt-2 space-y-1 border-t border-slate-100 pt-2">
                  {shownMethods.map((m) => (
                    <div key={m.method} className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-600">{m.method} · {m.count}x</span>
                      <span className="font-bold text-slate-800">Rp {fmtNum(m.total)}</span>
                    </div>
                  ))}
                </div>
              )}
            </button>
            );
          })}
        </div>
        {openGroup && (
          <div className="mt-3 rounded-2xl border border-slate-200">
            <div className="border-b border-slate-100 px-4 py-3 text-sm font-extrabold text-slate-900">
              Rincian {salesGroups?.groups.find((g) => g.channelId === openGroup)?.label} · {formatSalesRangeLabel(dateRange)}
            </div>
            {groupDetailLoading && groupRows.length === 0 ? (
              <div className="px-4 py-6 text-center text-sm text-slate-400">Memuat transaksi…</div>
            ) : visibleGroupRows.length === 0 ? (
              <div className="px-4 py-6 text-center text-sm text-slate-400">
                Tidak ada transaksi pada rentang ini.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleGroupRows.map((row) => {
                  const inner = (
                    <>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-slate-900">
                          {row.transactionNo}
                          {row.invoiceNo && row.invoiceNo !== row.transactionNo ? ` · ${row.invoiceNo}` : ""}
                        </div>
                        <div className="truncate text-xs text-slate-500">
                          {row.contactName}
                          {row.cashierName ? ` · ${row.cashierName}` : ""} · {row.paymentMethod}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-sm font-extrabold text-slate-900">Rp {fmtNum(row.grandTotal)}</div>
                        <div className="text-xs text-slate-400">
                          {new Date(row.transDate).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                        </div>
                      </div>
                    </>
                  );
                  const canVoid =
                    openGroup !== "manual" &&
                    row.status !== "VOID" &&
                    Boolean(
                      viewer?.isOwner ||
                        (viewer &&
                          row.cashierId === viewer.userId &&
                          viewer.activeShiftId &&
                          row.shiftId === viewer.activeShiftId),
                    );
                  return (
                    <div key={row.id} className="flex items-center gap-2 px-4 py-3 hover:bg-slate-50">
                      {row.invoiceId ? (
                        <Link prefetch={false} href={`/penjualan/${row.invoiceId}`} className="flex min-w-0 flex-1 items-center justify-between gap-3">
                          {inner}
                        </Link>
                      ) : (
                        <div className="flex min-w-0 flex-1 items-center justify-between gap-3">{inner}</div>
                      )}
                      {canVoid && (
                        <VoidTransactionButton
                          compact
                          transactionId={row.id}
                          transactionNo={row.transactionNo}
                          grandTotal={row.grandTotal}
                          onDone={() => void refreshGroupsAfterVoid()}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {groupCursor && (
              <button
                type="button"
                onClick={() => void loadMoreGroupRows()}
                disabled={groupDetailLoading}
                className="w-full border-t border-slate-100 px-4 py-3 text-sm font-bold text-blue-700 hover:bg-blue-50 disabled:opacity-50"
              >
                {groupDetailLoading ? "Memuat…" : "Muat Lagi"}
              </button>
            )}
          </div>
        )}
      </section>

      {/* Mobile View */}
      <div className="block lg:hidden space-y-3 pb-20">
        {/* Search Bar */}
        <label className="block text-xs font-bold text-slate-600" htmlFor="sales-search-mobile">Cari</label>
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            id="sales-search-mobile"
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Cari nomor / pelanggan..."
            className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-2xl text-sm shadow-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
          />
        </div>
        {renderRangeControl("mobile", "h-[42px] w-full rounded-2xl")}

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

        {/* Summary Strip */}
        <div className="flex items-center justify-between text-xs text-slate-500 px-1">
          <span>{filtered.length} tagihan</span>
          <span>
            Total: <strong className="text-slate-900">Rp {fmtNum(allGrandSum)}</strong>
          </span>
        </div>

        {/* Mobile Invoice Cards */}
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
                href={`/penjualan/${inv.id}`}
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
                        {inv.contact?.name || "Pelanggan Umum"}
                      </div>
                      <div className="text-xs text-slate-400 font-medium">{inv.invoiceNo}</div>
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
              Tidak ada tagihan penjualan.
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
          aria-label="Buat Tagihan Baru"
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
        <h1 className="text-[32px] font-bold leading-tight text-slate-900">Tagihan</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Link prefetch={false}
            href="/laporan"
            className={kledoBtn}
          >
            <BarChart3 className="w-4 h-4 text-slate-500" />
            Laporan
          </Link>
          <PanduanButton
            title="Panduan Tagihan"
            steps={["Klik + Tambah untuk membuat tagihan penjualan baru, pilih pelanggan, isi item, lalu simpan.",
              "Klik nomor tagihan untuk melihat detail dan menerima pembayaran (Total Dibayar, pemotongan, lampiran).",
              "Tab Jatuh Tempo menampilkan tagihan belum lunas yang melewati tanggal jatuh tempo; Lainnya berisi Void/Draf.",
              "Centang beberapa baris lalu Ubah Massal untuk Set Lunas atau Hapus terpilih.",
              "Filter menyaring per pelanggan dan rentang tanggal; Export CSV ada di menu titik tiga.",]}
          />
          <button
            type="button"
            onClick={openCreateForm}
            className={kledoBtnPrimary}
          >
            <Plus className="w-4 h-4" />
            Tambah
          </button>
          <ImportCsvButton kind="tagihan-penjualan" />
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
                "penjualan.csv",
                ["Nomor", "Pelanggan", "Tanggal", "Tgl. Jatuh Tempo", "Status", "Sisa Tagihan", "Total"],
                filtered.map((inv) => [
                  inv.invoiceNo,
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
              filterOpen || contactFilter || datePreset !== "lastYear"
                ? "border-blue-500 bg-blue-50 text-blue-700"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <Filter className="h-4 w-4" />
            Filter
          </button>
          <span className="text-xs font-medium text-slate-500">
            {selectedIds.length > 0 ? `${selectedIds.length} tagihan dipilih` : "Daftar Tagihan Penjualan"}
          </span>
          <DocTypePicker value="/penjualan" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-bold text-slate-600" htmlFor="sales-search-desktop">Cari</label>
          <div className="relative w-60">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="sales-search-desktop"
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Cari nomor / pelanggan..."
              className="h-[38px] w-full pl-8 pr-3 border border-slate-300 rounded-lg text-xs"
            />
          </div>
          {renderRangeControl("desktop", "h-[38px] rounded-lg")}
        </div>
      </div>

      {filterOpen && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <label className="text-xs font-semibold text-slate-600">
            Pelanggan
            <select
              value={contactFilter}
              onChange={(e) => {
                setContactFilter(e.target.value);
                setPage(1);
              }}
              className="mt-1 block h-9 min-w-52 rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-normal text-slate-800"
            >
              <option value="">Semua pelanggan</option>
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
              setSearch("");
              setStatusTab("ALL");
              applyRange(defaultSalesDateRange(), "lastYear");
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
              <th className="px-3 py-2.5">Pelanggan</th>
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
                onClick={() => router.push(`/penjualan/${inv.id}`)}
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
                  <Link prefetch={false} href={`/penjualan/${inv.id}`} className="text-blue-600 hover:underline">
                    {inv.invoiceNo}
                  </Link>
                </td>
                <td className="px-3 py-2.5">
                  <div className="font-medium text-slate-800">{inv.contact?.name || "-"}</div>
                  <div className="text-xs text-slate-400">{inv.itemCount} item</div>
                </td>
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
                      <Link prefetch={false} href={`/penjualan/${inv.id}`} className="flex items-center gap-2 px-4 py-2.5 text-[13px] text-slate-700 hover:bg-slate-50">
                        <Eye className="h-4 w-4 text-slate-500" /> Lihat
                      </Link>
                      <Link prefetch={false} href={`/penjualan/${inv.id}/edit`} className="flex items-center gap-2 px-4 py-2.5 text-[13px] text-slate-700 hover:bg-slate-50">
                        <Pencil className="h-4 w-4 text-slate-500" /> Edit
                      </Link>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {paged.length === 0 && (
              <tr>
                <td colSpan={10}>
                  <EmptyList label="Tidak ada data tagihan penjualan" />
                </td>
              </tr>
            )}
          </tbody>
          {paged.length > 0 && (
            <tfoot className="border-t border-slate-200 text-xs font-bold text-slate-900">
              <tr className="border-b border-slate-100">
                <td colSpan={8} className="px-3 py-2.5">
                  Subtotal
                </td>
                <td className="px-3 py-3 text-right">{fmtNum(pageBalanceSum)}</td>
                <td className="px-3 py-3 text-right">{fmtNum(pageGrandSum)}</td>
              </tr>
              <tr>
                <td colSpan={8} className="px-3 py-2.5">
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
        type="SALES_INVOICE"
        selectedItems={bulkSelectedItems}
      />
      </div>
    </div>
  );
}
