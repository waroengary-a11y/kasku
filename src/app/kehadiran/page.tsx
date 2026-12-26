import { AppShell } from "@/components/AppShell";
import { WorkforceModuleClient } from "@/components/WorkforceModuleClient";
import { requirePageSession } from "@/lib/require-page-session";
import { getRecentCashierShifts } from "@/lib/cashier-shifts";

export default async function AttendancePage() {
  const { session, company, isOwner } = await requirePageSession("attendance");
  const shifts = await getRecentCashierShifts(company.id, isOwner ? undefined : session.userId);
  return <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo} isOwner={isOwner}><WorkforceModuleClient module="attendance" shifts={shifts} /></AppShell>;
}
