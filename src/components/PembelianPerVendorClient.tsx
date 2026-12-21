"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  ReportShell,
  PembelianPerVendorTable,
} from "@/components/ReportTables";

export function PembelianPerVendorClient() {
  const now = new Date();
  const year = now.getFullYear();
  const [startDate, setStartDate] = useState(`${year}-01-01`);
  const [endDate, setEndDate] = useState(
    `${year}-12-31`
  );
  const [rows, setRows] = useState<unknown[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState("");

  // Ganti tanggal beruntun: debounce 300 ms + AbortController, jadi
  // hanya rentang terakhir yang benar-benar menarik laporan dan
  // respons lama yang terlambat tidak menimpa data baru.
  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<number | null>(null);

  const fetchData = useCallback(
    (sd: string, ed: string, immediate = false) => {
      setLoading(true);
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      const run = async () => {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        try {
          const qs = new URLSearchParams();
          if (sd) qs.set("startDate", sd);
          if (ed) qs.set("endDate", ed);
          const res = await fetch(`/api/reports/pembelian-per-vendor?${qs.toString()}`, {
            signal: controller.signal,
          });
          if (res.ok) {
            const data = await res.json();
            if (controller.signal.aborted) return;
            setRows(data.rows);
            setLastUpdated(
              new Date().toLocaleString("id-ID", {
                day: "2-digit",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })
            );
          }
        } catch {
          // Abort/gagal jaringan: data lama tetap tampil.
        } finally {
          if (abortRef.current === controller) setLoading(false);
        }
      };
      if (immediate) void run();
      else debounceRef.current = window.setTimeout(() => void run(), 300);
    },
    []
  );

  useEffect(() => {
    fetchData(startDate, endDate, true);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ReportShell
      title="Pembelian per Vendor"
      defaultStartDate={startDate}
      defaultEndDate={endDate}
      onDateChange={(sd, ed) => {
        setStartDate(sd);
        setEndDate(ed);
        fetchData(sd, ed);
      }}
    >
      {/* Info bar */}
      {lastUpdated && (
        <div className="flex items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-100 text-blue-700 font-medium">
            🕐 Data per {lastUpdated} · Baru saja diperbarui
          </span>
          <button
            onClick={() => fetchData(startDate, endDate, true)}
            className="text-slate-500 hover:text-slate-700"
          >
            ↻ Muat ulang
          </button>
        </div>
      )}

      {loading ? (
        <div className="py-10 text-center text-sm text-slate-500">
          Memuat laporan...
        </div>
      ) : (
        <PembelianPerVendorTable rows={rows as never[]} />
      )}
    </ReportShell>
  );
}
