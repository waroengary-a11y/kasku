import { AppShell } from "@/components/AppShell";
import { WorkforceModuleClient } from "@/components/WorkforceModuleClient";
import { requirePageSession } from "@/lib/require-page-session";

export default async function AttendancePage() {
  const { session, company, isOwner } = await requirePageSession("attendance");
  return <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}><WorkforceModuleClient module="attendance" /></AppShell>;
}
