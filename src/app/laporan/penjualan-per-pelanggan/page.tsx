import { requirePageSession } from "@/lib/require-page-session";
import { AppShell } from "@/components/AppShell";
import { PenjualanPerPelangganClient } from "@/components/PenjualanPerPelangganClient";


export default async function PenjualanPerPelangganPage() {
  const { session, company } = await requirePageSession("reports");

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo}>
      <PenjualanPerPelangganClient />
    </AppShell>
  );
}
