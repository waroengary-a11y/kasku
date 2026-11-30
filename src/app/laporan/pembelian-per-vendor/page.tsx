import { requirePageSession } from "@/lib/require-page-session";
import { AppShell } from "@/components/AppShell";
import { PembelianPerVendorClient } from "@/components/PembelianPerVendorClient";


export default async function PembelianPerVendorPage() {
  const { session, company } = await requirePageSession("reports");

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo}>
      <PembelianPerVendorClient />
    </AppShell>
  );
}
