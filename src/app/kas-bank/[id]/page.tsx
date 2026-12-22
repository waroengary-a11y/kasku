import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { CashAccountDetailClient } from "@/components/CashAccountDetailClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getCashAccountDetailData } from "@/lib/cash-bank";

// Server hanya mengambil akun + ringkasan saldo/masuk/keluar bulan
// ini (aggregate). Mutasi 50/halaman diambil client dari
// GET /api/cash-bank/movements?accountId=<id>, sama dengan Pages.
export default async function CashAccountDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, company } = await requirePageSession("cashBank");
  const { id } = await params;

  const data = await getCashAccountDetailData(company.id, id);
  if (!data) notFound();

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo}>
      <CashAccountDetailClient
        account={data.account}
        cashAccounts={data.cashAccounts}
        allAccounts={data.allAccounts}
        summary={data.summary}
        initialDate={new Date().toISOString().slice(0, 10)}
      />
    </AppShell>
  );
}
