"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  PaymentFormCard,
  type PaymentAccountOption,
  type PaymentFormValues,
} from "@/components/PaymentFormCard";
import { PrintableDocument } from "@/components/PrintableDocument";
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
  ItemsTable,
  KirimTagihanButton,
  MetaGrid,
  PrintDropdown,
  SummaryBlock,
  TransaksiCard,
  type TransaksiPayment,
} from "@/components/DocumentDetailKledo";
import {
  formatDDMMYYYY,
  itemDiscountPct,
  type PantauData,
} from "@/lib/document-detail-core";
import type { DocumentMeta } from "@/lib/document-meta-core";

type PaymentHistory = TransaksiPayment;

interface InvoiceDetail {
  id: string;
  invoiceNo: string;
  reference?: string | null;
  tag?: string | null;
  transDate: string;
  dueDate: string;
  status: string;
  subtotal: number;
  taxTotal: number;
  grandTotal: number;
  paidAmount: number;
  balanceDue: number;
  notes: string | null;
  contact: { id: string; name: string; email: string | null; phone: string | null; address: string | null };
  items: Array<{
    id: string;
    description: string;
    qty: number;
    unitPrice: number;
    taxRate: number;
    lineTotal: number;
    product?: { sku: string; name: string; unit: string } | null;
  }>;
}

export function InvoiceDetailClient({
  company,
  invoice,
  payments,
  cashAccounts,
  initialDate,
  nextPaymentNo,
  deductionAccounts = [],
  paymentTags = [],
  meta,
  pantau,
}: {
  company: { name: string; address: string | null; phone: string | null; email: string | null };
  invoice: InvoiceDetail;
  payments: PaymentHistory[];
  cashAccounts: Array<{ id: string; code?: string; name: string; balance: number }>;
  initialDate: string;
  nextPaymentNo?: string;
  deductionAccounts?: PaymentAccountOption[];
  paymentTags?: string[];
  meta?: DocumentMeta | null;
  pantau?: PantauData | null;
}) {
  const router = useRouter();

  async function handlePay(values: PaymentFormValues): Promise<string | null> {
    const form = new FormData();
    form.set("cashAccountId", values.cashAccountId);
    form.set("paymentDate", values.paymentDate);
    form.set("amount", String(values.amount));
    form.set("method", values.method);
    form.set("reference", values.reference);
    form.set("tag", values.tag);
    form.set("deductionAmount", String(values.deductionAmount));
    form.set("deductionAccountId", values.deductionAccountId);
    if (values.attachment) form.set("attachment", values.attachment);
    const res = await fetch(`/api/sales/invoices/${invoice.id}/payment`, {
      method: "POST",
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return data.error || "Gagal mencatat pembayaran.";
    router.refresh();
    return null;
  }

  async function handleDelete() {
    if (!confirm("Hapus tagihan penjualan ini? Jurnal dan pembayaran terkait akan dibalik, lalu stok penjualan dikembalikan. Jika ada pembayaran bersama atau data tidak cocok, transaksi tidak akan dihapus.")) return;
    const res = await fetch(`/api/sales/invoices/${invoice.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert(data.error || "Gagal menghapus tagihan.");
      return;
    }
    router.push("/penjualan");
    router.refresh();
  }

  const totalQty = invoice.items.reduce((sum, it) => sum + Number(it.qty), 0);
  const accountNameById = new Map(cashAccounts.map((a) => [a.id, a.name]));
  const potongan = invoice.subtotal + invoice.taxTotal - invoice.grandTotal;
  const extraRows = [
    ...(potongan > 0
      ? [{ label: "Potongan / Komisi / Diskon", amount: potongan, negative: true }]
      : []),
    ...(invoice.taxTotal > 0 ? [{ label: "Pajak", amount: invoice.taxTotal }] : []),
  ];
  const metaRows: Array<[string, React.ReactNode]> = [
    [
      "Pelanggan",
      <Link key="pelanggan" prefetch={false} href="/kontak" className="text-blue-600 hover:underline">
        {invoice.contact.name}
      </Link>,
    ],
    ["Nomor", invoice.invoiceNo],
    ["Tgl. Transaksi", formatDDMMYYYY(invoice.transDate)],
    ["Tgl. Jatuh Tempo", formatDDMMYYYY(invoice.dueDate)],
    ...(invoice.reference ? [["Referensi", invoice.reference] as [string, React.ReactNode]] : []),
    ...(invoice.tag ? [["Tag", invoice.tag] as [string, React.ReactNode]] : []),
    ...metaEntries("penjualan", invoice.id, meta, "Pelanggan"),
  ];
  if (!meta?.warehouseName) {
    metaRows.splice(4, 0, [
      "Gudang",
      <span key="gudang" className="text-blue-600">Unassigned</span>,
    ]);
  }

  return (
    <>
      <PrintableDocument
        docTitle="Invoice"
        docNo={invoice.invoiceNo}
        transDate={invoice.transDate}
        dueDate={invoice.dueDate}
        company={company}
        contactLabel="Tagihan Kepada"
        contact={invoice.contact}
        items={invoice.items.map((it) => ({
          id: it.id,
          description: it.description,
          qty: it.qty,
          unitPrice: it.unitPrice,
          taxRate: it.taxRate,
          lineTotal: it.lineTotal,
        }))}
        subtotal={invoice.subtotal}
        grandTotal={invoice.grandTotal}
        payments={payments.map((pay) => ({
          id: pay.id,
          paymentNo: pay.payment.paymentNo,
          paymentDate: pay.payment.paymentDate,
          method: pay.payment.method,
          allocatedAmount: pay.allocatedAmount,
        }))}
        balanceDue={invoice.balanceDue}
      />
      <div className="space-y-4 print:hidden">
        <div className="space-y-3">
          <KembaliButton href="/penjualan" label="Kembali" />
          <DetailTitle title={`Detil Tagihan ${invoice.invoiceNo}`} />
        </div>

        <DetailCard
          status={invoice.status}
          actions={
            <>
              <BuatBiayaButton
                prefill={{
                  contactId: invoice.contact.id,
                  reference: invoice.invoiceNo,
                  tag: invoice.tag || "",
                  items: invoice.items.map((it) => ({
                    description: it.description,
                    amount: Math.round(it.lineTotal),
                  })),
                }}
              />
              <DetailShareOverflow
                slug="penjualan"
                id={invoice.id}
                docNo={invoice.invoiceNo}
                contactName={invoice.contact.name}
                contactEmail={meta?.email || invoice.contact.email}
                contactPhone={invoice.contact.phone}
                grandTotal={invoice.grandTotal}
                status={invoice.status}
                editHref={invoice.status !== "VOID" ? `/penjualan/${invoice.id}/edit` : null}
                onDelete={invoice.status !== "VOID" ? handleDelete : null}
                middleActions={
                  <>
                    <PrintDropdown docNo={invoice.invoiceNo} />
                    <KirimTagihanButton
                      phone={invoice.contact.phone}
                      docNo={invoice.invoiceNo}
                      contactName={invoice.contact.name}
                      grandTotal={invoice.grandTotal}
                      balanceDue={invoice.balanceDue}
                      dueDate={invoice.dueDate}
                    />
                  </>
                }
              />
            </>
          }
        >
          <MetaGrid entries={metaRows} />
          <ItemsTable
            totalQty={totalQty}
            rows={invoice.items.map((it) => ({
              id: it.id,
              productLabel: it.product
                ? `${it.product.sku} - ${it.product.name}`
                : it.description,
              productHref: it.product ? "/produk" : undefined,
              description: it.product ? it.description : "",
              qty: it.qty,
              unit: it.product?.unit || "Pcs",
              discountPct: itemDiscountPct(it.qty, it.unitPrice, it.taxRate, it.lineTotal),
              unitPrice: it.unitPrice,
              taxRate: it.taxRate,
              lineTotal: it.lineTotal,
            }))}
          />
          <SummaryBlock
            subtotal={invoice.subtotal}
            extraRows={extraRows}
            totalLabel={invoice.notes?.includes("[Kasir ") ? "Penerimaan Bersih (Net)" : "Total"}
            grandTotal={invoice.grandTotal}
            payments={payments}
            accountNameById={accountNameById}
            balanceDue={invoice.balanceDue}
            notes={invoice.notes}
          />
        </DetailCard>

        {(invoice.status === "OPEN" || invoice.status === "PARTIAL") && (
          <PaymentFormCard
            title="Terima pembayaran"
            accountLabel="Dibayar Ke"
            cashAccounts={cashAccounts}
            initialAmount={invoice.balanceDue}
            initialDate={initialDate}
            nextPaymentNo={nextPaymentNo}
            deductionAccounts={deductionAccounts}
            paymentTags={paymentTags}
            onSubmit={handlePay}
          />
        )}

        <TransaksiCard
          payments={payments}
          transactionLabel="Terima Pembayaran Tagihan"
          emptyText="Belum ada pembayaran untuk tagihan ini."
        />

        <PantauLog pantau={pantau} />
      </div>
    </>
  );
}
