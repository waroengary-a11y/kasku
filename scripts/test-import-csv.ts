import assert from "node:assert";
import {
  importTemplateCsv,
  normalizeImportDate,
  parseCsv,
  parseImportCsv,
  parseImportNumber,
} from "../src/lib/import-csv-core";

// Parser: kutip, koma di dalam kutip, titik-koma Excel Indonesia.
assert.deepEqual(parseCsv('a,b\n"x,y",2'), [["a", "b"], ["x,y", "2"]]);
assert.deepEqual(parseCsv("a;b\n1;2"), [["a", "b"], ["1", "2"]]);
assert.deepEqual(parseCsv('\uFEFFa,b\r\n1,2\r\n'), [["a", "b"], ["1", "2"]]);

// Angka gaya Indonesia dan polos.
assert.equal(parseImportNumber("15000"), 15000);
assert.equal(parseImportNumber("15.000"), 15000);
assert.equal(parseImportNumber("15.000,50"), 15000.5);
assert.equal(parseImportNumber("abc"), null);

// Tanggal dua format.
assert.equal(normalizeImportDate("2026-12-25"), "2026-12-25");
assert.equal(normalizeImportDate("25/12/2026"), "2026-12-25");
assert.equal(normalizeImportDate("25-12-2026"), null);

// Template sendiri harus lolos parse tanpa error bentuk.
for (const kind of ["tagihan-penjualan", "tagihan-pembelian", "biaya"] as const) {
  const parsed = parseImportCsv(kind, importTemplateCsv(kind));
  assert.deepEqual(parsed.errors, [], `${kind}: ${JSON.stringify(parsed.errors)}`);
  assert.ok(parsed.groups.length >= 1);
}

// Pengelompokan per nomor dokumen + error per baris.
const csv = [
  "dokumen,pelanggan,tanggal,jatuh_tempo,referensi,tag,produk_sku,deskripsi,qty,harga,diskon_persen,pajak_persen",
  "1,Umum,2026-12-25,,,,,Ayam,2,15000,0,0",
  "1,Umum,2026-12-25,,,,,Teh,1,5000,0,0",
  "2,,bukan-tanggal,,,,,,0,-5,0,0",
].join("\n");
const parsed = parseImportCsv("tagihan-penjualan", csv);
assert.equal(parsed.groups.length, 2);
assert.equal(parsed.groups[0].rows.length, 2);
assert.ok(parsed.errors.some((e) => e.line === 4 && e.message.includes("Pelanggan")));
assert.ok(parsed.errors.some((e) => e.line === 4 && e.message.includes("Tanggal")));
assert.ok(parsed.errors.some((e) => e.line === 4 && e.message.includes("Deskripsi")));
assert.ok(parsed.errors.some((e) => e.line === 4 && e.message.includes("Qty")));

// Kolom hilang dilaporkan jelas.
const missing = parseImportCsv("biaya", "dokumen,tanggal\n1,2026-12-25");
assert.ok(missing.errors[0].message.includes("Kolom hilang"));

console.log("10 tes import-csv lolos");
