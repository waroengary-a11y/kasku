import { prisma } from "@/lib/prisma";
import {
  createExpenseDoc,
  createPurchaseBillDoc,
  createSalesInvoiceDoc,
} from "@/lib/document-create";
import {
  IMPORT_CONFIG,
  parseImportCsv,
  parseImportNumber,
  type ImportKind,
  type ImportPreviewDoc,
  type ImportResult,
} from "@/lib/import-csv-core";

// Server Import CSV: validasi SEMUA baris dulu (kontak/produk/akun
// dicocokkan satu query per jenis), baru simpan. Bila ada satu saja
// error validasi, tidak ada dokumen yang dibuat. Penyimpanan per
// dokumen lewat jalur form existing (jurnal/stok sama); kegagalan
// di tengah dilaporkan per dokumen, dokumen yang sudah jadi tidak
// dibatalkan diam-diam.

export async function runImportCsv(
  companyId: string,
  userId: string,
  kind: ImportKind,
  csvText: string,
  dryRun: boolean,
): Promise<ImportResult> {
  const cfg = IMPORT_CONFIG[kind];
  const parsed = parseImportCsv(kind, csvText);
  const errors = [...parsed.errors];
  const contactCol = kind === "tagihan-penjualan" ? "pelanggan" : kind === "tagihan-pembelian" ? "vendor" : "penerima";

  // Pencocokan master data: satu query per jenis.
  const contactNames = [...new Set(parsed.groups.map((g) => g.contactName).filter(Boolean))];
  const contacts = contactNames.length
    ? await prisma.contact.findMany({
        where: { companyId },
        select: { id: true, name: true, type: true },
      })
    : [];
  const contactByName = new Map<string, { id: string; name: string; type: string }>(contacts.map((c: { id: string; name: string; type: string }) => [c.name.trim().toLowerCase(), c]));

  const skus = [
    ...new Set(
      parsed.groups.flatMap((g) => g.rows.map((r) => r.values.produk_sku?.trim()).filter(Boolean)),
    ),
  ] as string[];
  const products = skus.length
    ? await prisma.product.findMany({
        where: { companyId, sku: { in: skus } },
        select: { id: true, sku: true, name: true, unit: true },
      })
    : [];
  const productBySku = new Map<string, { id: string; sku: string; name: string; unit: string }>(products.map((p: { id: string; sku: string; name: string; unit: string }) => [p.sku.toLowerCase(), p]));

  const accountCodes = [
    ...new Set(
      parsed.groups.flatMap((g) =>
        g.rows.flatMap((r) => [r.values.akun_kode?.trim(), r.values.bayar_dari_kode?.trim()]).filter(Boolean),
      ),
    ),
  ] as string[];
  const accounts = accountCodes.length
    ? await prisma.account.findMany({
        where: { companyId, code: { in: accountCodes } },
        select: { id: true, code: true, name: true, isCashBank: true },
      })
    : [];
  const accountByCode = new Map<string, { id: string; code: string; name: string; isCashBank: boolean }>(accounts.map((a: { id: string; code: string; name: string; isCashBank: boolean }) => [a.code.toLowerCase(), a]));

  const preview: ImportPreviewDoc[] = [];
  for (const group of parsed.groups) {
    const contact = group.contactName
      ? contactByName.get(group.contactName.toLowerCase())
      : undefined;
    if (group.contactName && !contact) {
      errors.push({
        line: group.rows[0].line,
        message: `${cfg.contactLabel} "${group.contactName}" tidak ditemukan di Kontak. Tambahkan dulu di menu Kontak.`,
      });
    }
    let grandTotal = 0;
    for (const row of group.rows) {
      const v = row.values;
      if (kind === "biaya") {
        if (v.akun_kode.trim() && !accountByCode.has(v.akun_kode.trim().toLowerCase())) {
          errors.push({ line: row.line, message: `Kode akun "${v.akun_kode}" tidak ditemukan.` });
        }
        if (v.bayar_dari_kode.trim()) {
          const payAccount = accountByCode.get(v.bayar_dari_kode.trim().toLowerCase());
          if (!payAccount) {
            errors.push({ line: row.line, message: `Kode akun bayar "${v.bayar_dari_kode}" tidak ditemukan.` });
          } else if (!payAccount.isCashBank) {
            errors.push({
              line: row.line,
              message: `Akun "${v.bayar_dari_kode}" bukan akun kas/bank, tidak bisa jadi sumber pembayaran.`,
            });
          }
        }
        grandTotal += parseImportNumber(v.jumlah) ?? 0;
      } else {
        if (v.produk_sku.trim() && !productBySku.has(v.produk_sku.trim().toLowerCase())) {
          errors.push({ line: row.line, message: `SKU produk "${v.produk_sku}" tidak ditemukan.` });
        }
        const qty = parseImportNumber(v.qty) ?? 0;
        const price = parseImportNumber(kind === "tagihan-penjualan" ? v.harga : v.harga_beli) ?? 0;
        const discount = parseImportNumber(v.diskon_persen || "0") ?? 0;
        const tax = parseImportNumber(v.pajak_persen || "0") ?? 0;
        const net = qty * price * (1 - discount / 100);
        grandTotal += net + net * (tax / 100);
      }
    }
    preview.push({
      key: group.key,
      contactName: group.contactName || "-",
      transDate: group.transDate,
      dueDate: group.dueDate,
      itemCount: group.rows.length,
      grandTotal: Math.round(grandTotal),
    });
  }

  errors.sort((a, b) => a.line - b.line);
  const base: ImportResult = {
    ok: errors.length === 0,
    dryRun,
    totalRows: parsed.totalRows,
    docs: preview,
    errors,
    created: [],
    failed: [],
  };
  if (dryRun || errors.length > 0) return base;

  // Simpan: validasi lolos semua, buat dokumen satu per satu lewat
  // jalur existing. Satu dokumen gagal tidak menggagalkan sisanya,
  // tetapi dilaporkan jelas per dokumen.
  for (const group of parsed.groups) {
    try {
      const contact = group.contactName
        ? contactByName.get(group.contactName.toLowerCase())
        : undefined;
      if (kind === "biaya") {
        const payCode = group.rows.find((r) => r.values.bayar_dari_kode.trim())?.values.bayar_dari_kode.trim();
        const expense = await createExpenseDoc(companyId, userId, {
          contactId: contact?.id || undefined,
          transDate: group.transDate,
          dueDate: group.dueDate || undefined,
          reference: group.reference || undefined,
          tag: group.tag || undefined,
          payFromAccountId: payCode
            ? accountByCode.get(payCode.toLowerCase())?.id
            : undefined,
          items: group.rows.map((r) => ({
            accountId: accountByCode.get(r.values.akun_kode.trim().toLowerCase())?.id,
            description: r.values.deskripsi,
            amount: parseImportNumber(r.values.jumlah) ?? 0,
          })),
        });
        base.created.push({
          key: group.key,
          docNo: (expense as { expenseNo: string }).expenseNo,
          path: `/biaya/${expense.id}`,
        });
      } else if (kind === "tagihan-penjualan") {
        const invoice = await createSalesInvoiceDoc(companyId, userId, {
          contactId: contact?.id,
          transDate: group.transDate,
          dueDate: group.dueDate || group.transDate,
          reference: group.reference || undefined,
          tag: group.tag || undefined,
          items: group.rows.map((r) => ({
            productId: r.values.produk_sku.trim()
              ? productBySku.get(r.values.produk_sku.trim().toLowerCase())?.id
              : undefined,
            description: r.values.deskripsi,
            qty: parseImportNumber(r.values.qty) ?? 0,
            unitPrice: parseImportNumber(r.values.harga) ?? 0,
            discount: parseImportNumber(r.values.diskon_persen || "0") ?? 0,
            taxRate: parseImportNumber(r.values.pajak_persen || "0") ?? 0,
          })),
        });
        base.created.push({
          key: group.key,
          docNo: (invoice as { invoiceNo: string }).invoiceNo,
          path: `/penjualan/${invoice.id}`,
        });
      } else {
        const bill = await createPurchaseBillDoc(companyId, userId, {
          contactId: contact?.id,
          transDate: group.transDate,
          dueDate: group.dueDate || group.transDate,
          reference: group.reference || undefined,
          tag: group.tag || undefined,
          items: group.rows.map((r) => {
            const product = r.values.produk_sku.trim()
              ? productBySku.get(r.values.produk_sku.trim().toLowerCase())
              : undefined;
            return {
              productId: product?.id,
              description: r.values.deskripsi,
              qty: parseImportNumber(r.values.qty) ?? 0,
              unit: product?.unit,
              unitCost: parseImportNumber(r.values.harga_beli) ?? 0,
              taxRate: parseImportNumber(r.values.pajak_persen || "0") ?? 0,
            };
          }),
        });
        base.created.push({
          key: group.key,
          docNo: (bill as { billNo: string }).billNo,
          path: `/pembelian/${bill.id}`,
        });
      }
    } catch (err) {
      base.failed.push({
        key: group.key,
        message: err instanceof Error ? err.message : "Gagal membuat dokumen.",
      });
    }
  }
  base.ok = base.failed.length === 0;
  return base;
}
