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

interface BillDetail {
  id: string;
  billNo: string;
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
  contact: { id: string; name: string; email: string | null; phone: string | null; address: string | null };
  items: Array<{
    id: string;
    description: string;
    qty: number;
    unitCost: number;
    taxRate: number;
    lineTotal: number;
    product?: { sku: string; name: string; unit: string } | null;
  }>;
}

export function BillDetailClient({
  company,
  bill,
  payments,
  cashAccounts,
  initialDate,
  isOwner,
  shiftCashAccount,
  nextPaymentNo,
  deductionAccounts = [],
  paymentTags = [],
  meta,
  pantau,
}: {
  company: { name: string; address: string | null; phone: string | null; email: string | null };
  bill: BillDetail;
  payments: PaymentHistory[];
  cashAccounts: Array<{ id: string; code?: string; name: string; balance: number }>;
  initialDate: string;
  isOwner: boolean;
  nextPaymentNo?: string;
  deductionAccounts?: PaymentAccountOption[];
  paymentTags?: string[];
  meta?: DocumentMeta | null;
  pantau?: PantauData | null;
  // Akun kas shift OPEN milik kasir ini; null = belum buka shift (pembayaran
  // tunai diblokir). Owner tidak memakainya: tetap memilih akun kas manual.
  shiftCashAccount: { id: string; name: string } | null;
}) {
  const router = useRouter();
  const cashierBlocked = !isOwner && !shiftCashAccount;

  async function handlePay(values: PaymentFormValues): Promise<string | null> {
    if (cashierBlocked) {
      return "Shift belum dibuka. Buka shift dulu di Kasir POS untuk membayar tunai dari akun kas shift aktif.";
    }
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
    const res = await fetch(`/api/purchases/invoices/${bill.id}/payment`, {
      method: "POST",
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return data.error || "Gagal mencatat pembayaran.";
    router.refresh();
    return null;
  }

  async function handleDelete() {
    if (!confirm("Hapus tagihan pembelian ini? Jurnal dan pembayaran terkait akan dibalik, lalu stok pembelian dikurangi. Jika stok tidak cukup, ada pembayaran bersama, atau data tidak cocok, transaksi tidak akan dihapus.")) return;
    const res = await fetch(`/api/purchases/invoices/${bill.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert(data.error || "Gagal menghapus tagihan pembelian.");
      return;
    }
    router.push("/pembelian");
    router.refresh();
  }

  const totalQty = bill.items.reduce((sum, it) => sum + Number(it.qty), 0);
  const accountNameById = new Map(cashAccounts.map((a) => [a.id, a.name]));
  const potongan = bill.subtotal + bill.taxTotal - bill.grandTotal;
  const extraRows = [
    ...(potongan > 0
      ? [{ label: "Pemotongan / Diskon", amount: potongan, negative: true }]
      : []),
    ...(bill.taxTotal > 0 ? [{ label: "Pajak", amount: bill.taxTotal }] : []),
  ];
  const metaRows: Array<[string, React.ReactNode]> = [
    [
      "Vendor",
      <Link key="vendor" prefetch={false} href="/kontak" className="text-blue-600 hover:underline">
        {bill.contact.name}
      </Link>,
    ],
    ["Nomor", bill.billNo],
    ["Tgl. Transaksi", formatDDMMYYYY(bill.transDate)],
    ["Tgl. Jatuh Tempo", formatDDMMYYYY(bill.dueDate)],
    ...(bill.reference ? [["Referensi", bill.reference] as [string, React.ReactNode]] : []),
    ...(bill.tag ? [["Tag", bill.tag] as [string, React.ReactNode]] : []),
    ...metaEntries("pembelian", bill.id, meta, "Vendor"),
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
        docTitle="Tagihan Pembelian"
        docNo={bill.billNo}
        transDate={bill.transDate}
        dueDate={bill.dueDate}
        company={company}
        contactLabel="Supplier / Dari"
        contact={bill.contact}
        items={bill.items.map((it) => ({
          id: it.id,
          description: it.description,
          qty: it.qty,
          unitPrice: it.unitCost,
          taxRate: it.taxRate,
          lineTotal: it.lineTotal,
        }))}
        subtotal={bill.subtotal}
        grandTotal={bill.grandTotal}
        payments={payments.map((pay) => ({
          id: pay.id,
          paymentNo: pay.payment.paymentNo,
          paymentDate: pay.payment.paymentDate,
          method: pay.payment.method,
          allocatedAmount: pay.allocatedAmount,
        }))}
        balanceDue={bill.balanceDue}
      />
      <div className="space-y-4 print:hidden">
        <div className="space-y-3">
          <KembaliButton href="/pembelian" label="Kembali" />
          <DetailTitle title={`Detil Tagihan ${bill.billNo}`} />
        </div>

        <DetailCard
          status={bill.status}
          actions={
            <>
              <BuatBiayaButton
                prefill={{
                  contactId: bill.contact.id,
                  reference: bill.billNo,
                  tag: bill.tag || "",
                  items: bill.items.map((it) => ({
                    description: it.description,
                    amount: Math.round(it.lineTotal),
                  })),
                }}
              />
              <DetailShareOverflow
                slug="pembelian"
                id={bill.id}
                docNo={bill.billNo}
                contactName={bill.contact.name}
                contactEmail={meta?.email || bill.contact.email}
                contactPhone={bill.contact.phone}
                grandTotal={bill.grandTotal}
                status={bill.status}
                editHref={bill.status !== "VOID" ? `/pembelian/${bill.id}/edit` : null}
                onDelete={bill.status !== "VOID" ? handleDelete : null}
                middleActions={
                  <>
                    <PrintDropdown docNo={bill.billNo} />
                    <KirimTagihanButton
                      label="Kirim Pembayaran"
                      phone={bill.contact.phone}
                      docNo={bill.billNo}
                      contactName={bill.contact.name}
                      grandTotal={bill.grandTotal}
                      balanceDue={bill.balanceDue}
                      dueDate={bill.dueDate}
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
            rows={bill.items.map((it) => ({
              id: it.id,
              productLabel: it.product
                ? `${it.product.sku} - ${it.product.name}`
                : it.description,
              productHref: it.product ? "/produk" : undefined,
              description: it.product ? it.description : "",
              qty: it.qty,
              unit: it.product?.unit || "Pcs",
              discountPct: itemDiscountPct(it.qty, it.unitCost, it.taxRate, it.lineTotal),
              unitPrice: it.unitCost,
              taxRate: it.taxRate,
              lineTotal: it.lineTotal,
            }))}
          />
          <SummaryBlock
            subtotal={bill.subtotal}
            extraRows={extraRows}
            grandTotal={bill.grandTotal}
            payments={payments}
            accountNameById={accountNameById}
            balanceDue={bill.balanceDue}
          />
        </DetailCard>

        {(bill.status === "OPEN" || bill.status === "PARTIAL") && (
          <PaymentFormCard
            title="Kirim pembayaran"
            accountLabel="Dibayar Dari"
            cashAccounts={cashAccounts}
            lockedAccount={
              !isOwner && shiftCashAccount
                ? {
                    id: shiftCashAccount.id,
                    name: shiftCashAccount.name,
                    code: cashAccounts.find((a) => a.id === shiftCashAccount.id)?.code,
                  }
                : null
            }
            initialAmount={bill.balanceDue}
            initialDate={initialDate}
            nextPaymentNo={nextPaymentNo}
            deductionAccounts={deductionAccounts}
            paymentTags={paymentTags}
            disabledReason={
              cashierBlocked
                ? "Shift belum dibuka. Buka shift dulu di Kasir POS untuk membayar tunai dari akun kas shift aktif."
                : null
            }
            onSubmit={handlePay}
          />
        )}

        <TransaksiCard
          payments={payments}
          transactionLabel="Kirim Pembayaran Tagihan"
          emptyText="Belum ada pembayaran untuk tagihan pembelian ini."
        />

        <PantauLog pantau={pantau} />
      </div>
    </>
  );
}
