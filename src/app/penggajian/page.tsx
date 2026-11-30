import { AppShell } from "@/components/AppShell";
import { WorkforceModuleClient } from "@/components/WorkforceModuleClient";
import { requirePageSession } from "@/lib/require-page-session";

export default async function PayrollPage() {
  const { session, company, isOwner } = await requirePageSession("payroll");
  return <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}><WorkforceModuleClient module="payroll" /></AppShell>;
}
