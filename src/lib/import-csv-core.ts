// Import CSV Tagihan Penjualan/Pembelian/Biaya pola Kledo: template
// unduh, pratinjau, validasi per baris, simpan batch. Modul murni:
// parser CSV (koma/titik-koma, kutip), pengelompokan baris item
// menjadi dokumen, validasi bentuk. Pencocokan kontak/produk/akun
// dilakukan server (satu query per jenis, bukan per baris).

export type ImportKind = "tagihan-penjualan" | "tagihan-pembelian" | "biaya";

export const IMPORT_KINDS: ImportKind[] = ["tagihan-penjualan", "tagihan-pembelian", "biaya"];

export function isImportKind(v: string): v is ImportKind {
  return (IMPORT_KINDS as string[]).includes(v);
}

export interface ImportConfig {
  kind: ImportKind;
  title: string;
  contactLabel: string;
  columns: string[];
  templateRows: string[][];
  notes: string[];
}

export const IMPORT_CONFIG: Record<ImportKind, ImportConfig> = {
  "tagihan-penjualan": {
    kind: "tagihan-penjualan",
    title: "Tagihan Penjualan",
    contactLabel: "Pelanggan",
    columns: [
      "dokumen", "pelanggan", "tanggal", "jatuh_tempo", "referensi", "tag",
      "produk_sku", "deskripsi", "qty", "harga", "diskon_persen", "pajak_persen",
    ],
    templateRows: [
      ["1", "Pelanggan Umum", "2026-12-25", "2027-01-24", "PO-001", "", "AYAM-GEPREK", "Ayam Geprek", "2", "15000", "0", "0"],
      ["1", "Pelanggan Umum", "2026-12-25", "2027-01-24", "PO-001", "", "", "Es Teh", "2", "5000", "0", "0"],
    ],
    notes: [
      "Satu baris = satu item. Baris dengan nomor dokumen sama menjadi satu tagihan.",
      "Nama pelanggan harus sudah ada di Kontak (persis sama, tidak peka huruf besar/kecil).",
      "produk_sku boleh kosong untuk item bebas; bila diisi harus SKU produk yang ada.",
      "Tanggal format YYYY-MM-DD atau DD/MM/YYYY. Angka tanpa pemisah ribuan.",
    ],
  },
  "tagihan-pembelian": {
    kind: "tagihan-pembelian",
    title: "Tagihan Pembelian",
    contactLabel: "Vendor",
    columns: [
      "dokumen", "vendor", "tanggal", "jatuh_tempo", "referensi", "tag",
      "produk_sku", "deskripsi", "qty", "harga_beli", "pajak_persen",
    ],
    templateRows: [
      ["1", "Supplier Ayam", "2026-12-25", "2027-01-24", "INV-SUP-001", "", "AYAM-UTUH", "Ayam utuh 1 kg", "10", "32000", "0"],
      ["1", "Supplier Ayam", "2026-12-25", "2027-01-24", "INV-SUP-001", "", "", "Minyak goreng 2L", "6", "38000", "0"],
    ],
    notes: [
      "Satu baris = satu item. Baris dengan nomor dokumen sama menjadi satu tagihan pembelian.",
      "Nama vendor harus sudah ada di Kontak (persis sama, tidak peka huruf besar/kecil).",
      "produk_sku boleh kosong; item ber-SKU produk lacak inventori menambah stok seperti form Pembelian.",
      "Tanggal format YYYY-MM-DD atau DD/MM/YYYY. Angka tanpa pemisah ribuan.",
    ],
  },
  biaya: {
    kind: "biaya",
    title: "Biaya",
    contactLabel: "Penerima",
    columns: [
      "dokumen", "penerima", "tanggal", "jatuh_tempo", "referensi", "tag",
      "akun_kode", "deskripsi", "jumlah", "bayar_dari_kode",
    ],
    templateRows: [
      ["1", "PLN", "2026-12-25", "", "TAG-LISTRIK-12", "", "6-10001", "Listrik Desember", "450000", ""],
      ["2", "", "2026-12-25", "", "", "", "6-10002", "Gas 3 kg", "22000", "1-10001"],
    ],
    notes: [
      "Satu baris = satu item biaya. Baris dengan nomor dokumen sama menjadi satu biaya.",
      "akun_kode adalah kode akun biaya dari menu Akun. Penerima boleh kosong.",
      "bayar_dari_kode diisi kode akun kas/bank bila langsung dibayar; kosong = belum dibayar.",
      "Tanggal format YYYY-MM-DD atau DD/MM/YYYY. Angka tanpa pemisah ribuan.",
    ],
  },
};

export function importTemplateCsv(kind: ImportKind): string {
  const cfg = IMPORT_CONFIG[kind];
  const esc = (v: string) => (/[",;\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [cfg.columns, ...cfg.templateRows].map((row) => row.map(esc).join(",")).join("\n") + "\n";
}

// Parser CSV kecil: deteksi pemisah , atau ; dari baris pertama,
// dukung kutip ganda + kutip di dalam kutip, CRLF, BOM.
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = firstLine.split(";").length > firstLine.split(",").length ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell.trim());
      cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

export interface ImportRow {
  line: number; // nomor baris di berkas (header = 1)
  values: Record<string, string>;
}

export interface ImportDocGroup {
  key: string;
  rows: ImportRow[];
  contactName: string;
  transDate: string;
  dueDate: string;
  reference: string;
  tag: string;
}

export interface ImportParseResult {
  groups: ImportDocGroup[];
  errors: Array<{ line: number; message: string }>;
  totalRows: number;
}

export function normalizeImportDate(value: string): string | null {
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

export function parseImportNumber(value: string): number | null {
  const v = value.trim().replace(/\s/g, "");
  if (v === "") return null;
  // Terima 15000, 15000.5, dan gaya Indonesia 15.000 / 15.000,50.
  let normalized = v;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(v)) {
    normalized = v.replace(/\./g, "").replace(",", ".");
  } else if (/^-?\d+,\d+$/.test(v)) {
    normalized = v.replace(",", ".");
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

const CONTACT_COLUMN: Record<ImportKind, string> = {
  "tagihan-penjualan": "pelanggan",
  "tagihan-pembelian": "vendor",
  biaya: "penerima",
};

export function parseImportCsv(kind: ImportKind, text: string): ImportParseResult {
  const cfg = IMPORT_CONFIG[kind];
  const rows = parseCsv(text);
  const errors: Array<{ line: number; message: string }> = [];
  if (rows.length === 0) {
    return { groups: [], errors: [{ line: 1, message: "Berkas kosong." }], totalRows: 0 };
  }
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const missing = cfg.columns.filter((c) => !header.includes(c));
  if (missing.length > 0) {
    return {
      groups: [],
      errors: [{ line: 1, message: `Kolom hilang: ${missing.join(", ")}. Unduh template untuk format yang benar.` }],
      totalRows: 0,
    };
  }
  const colIndex = new Map(header.map((h, i) => [h, i]));
  const dataRows: ImportRow[] = rows.slice(1).map((cells, i) => {
    const values: Record<string, string> = {};
    for (const col of cfg.columns) values[col] = cells[colIndex.get(col) ?? -1] ?? "";
    return { line: i + 2, values };
  });
  if (dataRows.length === 0) {
    return { groups: [], errors: [{ line: 2, message: "Tidak ada baris data sesudah header." }], totalRows: 0 };
  }
  if (dataRows.length > 500) {
    return {
      groups: [],
      errors: [{ line: 1, message: "Maksimal 500 baris per import. Pecah berkas menjadi beberapa bagian." }],
      totalRows: dataRows.length,
    };
  }

  const contactCol = CONTACT_COLUMN[kind];
  const groups = new Map<string, ImportDocGroup>();
  for (const row of dataRows) {
    const v = row.values;
    const key = v.dokumen.trim();
    if (!key) {
      errors.push({ line: row.line, message: "Kolom dokumen wajib diisi (penanda pengelompokan item)." });
      continue;
    }
    const transDate = normalizeImportDate(v.tanggal);
    if (!transDate) {
      errors.push({ line: row.line, message: `Tanggal tidak valid: "${v.tanggal}". Pakai YYYY-MM-DD atau DD/MM/YYYY.` });
    }
    const dueDate = v.jatuh_tempo.trim() ? normalizeImportDate(v.jatuh_tempo) : transDate;
    if (v.jatuh_tempo.trim() && !dueDate) {
      errors.push({ line: row.line, message: `Jatuh tempo tidak valid: "${v.jatuh_tempo}".` });
    }
    if (kind !== "biaya" && !v[contactCol].trim()) {
      errors.push({ line: row.line, message: `${cfg.contactLabel} wajib diisi.` });
    }
    if (!v.deskripsi.trim()) {
      errors.push({ line: row.line, message: "Deskripsi item wajib diisi." });
    }
    if (kind === "biaya") {
      if (!v.akun_kode.trim()) errors.push({ line: row.line, message: "akun_kode wajib diisi." });
      const amount = parseImportNumber(v.jumlah);
      if (amount === null || amount <= 0) {
        errors.push({ line: row.line, message: `Jumlah harus angka lebih dari 0: "${v.jumlah}".` });
      }
    } else {
      const qty = parseImportNumber(v.qty);
      if (qty === null || qty <= 0) {
        errors.push({ line: row.line, message: `Qty harus angka lebih dari 0: "${v.qty}".` });
      }
      const priceCol = kind === "tagihan-penjualan" ? "harga" : "harga_beli";
      const price = parseImportNumber(v[priceCol]);
      if (price === null || price < 0) {
        errors.push({ line: row.line, message: `${priceCol} harus angka 0 atau lebih: "${v[priceCol]}".` });
      }
      for (const pctCol of ["diskon_persen", "pajak_persen"]) {
        if (v[pctCol] !== undefined && v[pctCol].trim() !== "") {
          const pct = parseImportNumber(v[pctCol]);
          if (pct === null || pct < 0 || pct > 100) {
            errors.push({ line: row.line, message: `${pctCol} harus 0-100: "${v[pctCol]}".` });
          }
        }
      }
    }

    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        rows: [],
        contactName: v[contactCol].trim(),
        transDate: transDate ?? "",
        dueDate: dueDate ?? "",
        reference: v.referensi.trim(),
        tag: v.tag.trim(),
      };
      groups.set(key, group);
    } else {
      if (group.contactName.toLowerCase() !== v[contactCol].trim().toLowerCase()) {
        errors.push({
          line: row.line,
          message: `Dokumen ${key}: ${cfg.contactLabel.toLowerCase()} berbeda dari baris pertama dokumen ini.`,
        });
      }
      if (transDate && group.transDate && group.transDate !== transDate) {
        errors.push({ line: row.line, message: `Dokumen ${key}: tanggal berbeda dari baris pertama dokumen ini.` });
      }
    }
    group.rows.push(row);
  }

  return { groups: [...groups.values()], errors, totalRows: dataRows.length };
}

export interface ImportPreviewDoc {
  key: string;
  contactName: string;
  transDate: string;
  dueDate: string;
  itemCount: number;
  grandTotal: number;
}

export interface ImportResult {
  ok: boolean;
  dryRun: boolean;
  totalRows: number;
  docs: ImportPreviewDoc[];
  errors: Array<{ line: number; message: string }>;
  created: Array<{ key: string; docNo: string; path: string }>;
  failed: Array<{ key: string; message: string }>;
}

