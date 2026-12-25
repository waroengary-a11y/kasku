"use client";

// Import CSV pola Kledo: unduh template, pilih berkas, pratinjau
// dokumen + error per baris dari server (dryRun, nol tulisan),
// lalu Import menyimpan batch. Dipakai daftar Tagihan Penjualan,
// Tagihan Pembelian, dan Biaya.

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Download, FileUp, X } from "lucide-react";
import { kledoBtn, kledoBtnPrimary } from "@/components/list-chrome";
import {
  IMPORT_CONFIG,
  importTemplateCsv,
  type ImportKind,
  type ImportResult,
} from "@/lib/import-csv-core";


const fmtNum = (v: number) => Math.round(v || 0).toLocaleString("id-ID");

export function ImportCsvButton({ kind }: { kind: ImportKind }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={kledoBtn}>
        <FileUp className="h-4 w-4 text-slate-500" /> Import
      </button>
      {open && <ImportCsvModal kind={kind} onClose={() => setOpen(false)} />}
    </>
  );
}

function ImportCsvModal({ kind, onClose }: { kind: ImportKind; onClose: () => void }) {
  const cfg = IMPORT_CONFIG[kind];
  const router = useRouter();
  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function downloadTemplate() {
    const url = URL.createObjectURL(
      new Blob(["\ufeff" + importTemplateCsv(kind)], { type: "text/csv;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `template-import-${kind}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function readFile(file: File) {
    setFileName(file.name);
    setResult(null);
    setError("");
    const text = await file.text();
    setCsvText(text);
    await preview(text);
  }

  async function preview(text: string) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/import/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv: text, dryRun: true }),
      });
      const data = (await res.json().catch(() => ({}))) as ImportResult & { error?: string };
      if (!res.ok && !data.errors) throw new Error(data.error || "Gagal membaca berkas CSV.");
      setResult(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal membaca berkas CSV.");
    } finally {
      setBusy(false);
    }
  }

  async function runImport() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/import/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv: csvText, dryRun: false }),
      });
      const data = (await res.json().catch(() => ({}))) as ImportResult & { error?: string };
      if (!data.docs && !data.created) throw new Error(data.error || "Gagal import CSV.");
      setResult(data);
      if (data.created.length > 0) router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal import CSV.");
    } finally {
      setBusy(false);
    }
  }

  const canImport = result?.dryRun && result.errors.length === 0 && result.docs.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4">
      <div className="w-full max-w-2xl space-y-4 rounded-2xl bg-white p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">Import {cfg.title}</h2>
          <button
            type="button"
            aria-label="Tutup"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ol className="list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-slate-600">
          <li>Unduh template, isi di Excel/Google Sheets, simpan sebagai CSV.</li>
          {cfg.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
          <li>Pratinjau memeriksa semua baris dulu. Bila ada error, tidak ada yang tersimpan.</li>
        </ol>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={downloadTemplate} className={kledoBtn}>
            <Download className="h-4 w-4 text-slate-500" /> Unduh Template
          </button>
          <label className={`${kledoBtn} cursor-pointer`}>
            <FileUp className="h-4 w-4 text-slate-500" />
            {fileName || "Pilih Berkas CSV"}
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void readFile(file);
              }}
            />
          </label>
          {busy && <span className="text-xs text-slate-500">Memproses…</span>}
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
        )}

        {result && (
          <div className="space-y-3">
            {result.errors.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-xl border border-red-200 bg-red-50 p-3 text-[13px] text-red-700">
                <div className="font-bold">{result.errors.length} error — perbaiki berkas lalu pilih lagi:</div>
                <ul className="mt-1.5 space-y-1">
                  {result.errors.map((e, i) => (
                    <li key={i}>
                      Baris {e.line}: {e.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {result.docs.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
                      <th className="px-3 py-2">Dokumen</th>
                      <th className="px-3 py-2">{cfg.contactLabel}</th>
                      <th className="px-3 py-2">Tanggal</th>
                      <th className="px-3 py-2 text-right">Item</th>
                      <th className="px-3 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.docs.map((d) => (
                      <tr key={d.key}>
                        <td className="px-3 py-2 font-medium text-slate-800">{d.key}</td>
                        <td className="px-3 py-2 text-slate-700">{d.contactName}</td>
                        <td className="px-3 py-2 text-slate-600">{d.transDate}</td>
                        <td className="px-3 py-2 text-right text-slate-700">{d.itemCount}</td>
                        <td className="px-3 py-2 text-right font-medium text-slate-900">{fmtNum(d.grandTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {result.created.length > 0 && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-[13px] text-emerald-800">
                <div className="font-bold">{result.created.length} dokumen berhasil dibuat:</div>
                <ul className="mt-1 space-y-0.5">
                  {result.created.map((c) => (
                    <li key={c.key}>
                      Dokumen {c.key} → <span className="font-semibold">{c.docNo}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {result.failed.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-800">
                <div className="font-bold">{result.failed.length} dokumen gagal dibuat:</div>
                <ul className="mt-1 space-y-0.5">
                  {result.failed.map((f) => (
                    <li key={f.key}>
                      Dokumen {f.key}: {f.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={kledoBtn}>
            Tutup
          </button>
          <button
            type="button"
            disabled={!canImport || busy}
            onClick={() => void runImport()}
            className={`${kledoBtnPrimary} disabled:opacity-50`}
          >
            Import {result?.docs.length ?? 0} Dokumen
          </button>
        </div>
      </div>
    </div>
  );
}
