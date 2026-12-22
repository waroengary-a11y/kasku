import { AppShell } from "@/components/AppShell";
import { CashBankClient } from "@/components/CashBankClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getCashBankPageData } from "@/lib/cash-bank";

// Server hanya mengambil akun + saldo (aggregate/snapshot).
// Log mutasi + setoran diambil client dari
// GET /api/cash-bank/movements dan GET /api/cash-deposits,
// sama persis dengan versi Pages.
export default async function CashBankPage() {
  const { session, company, isOwner } = await requirePageSession("cashBank");
  const { cashAccounts, allAccounts } = await getCashBankPageData(company.id);

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo}>
      <CashBankClient
        cashAccounts={cashAccounts}
        allAccounts={allAccounts}
        initialDate={new Date().toISOString().slice(0, 10)}
        isOwner={isOwner}
      />
    </AppShell>
  );
}
