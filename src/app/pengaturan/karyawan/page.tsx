import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { EmployeesClient } from "@/components/EmployeesClient";
import { prisma } from "@/lib/prisma";
import { requirePageSession } from "@/lib/require-page-session";
import { DEFAULT_EMPLOYEE_PERMISSIONS, parseEmployeeSalesChannels, parsePermissionMap } from "@/lib/permissions";

export default async function EmployeesPage() {
  const { session, company } = await requirePageSession();
  const membership = await prisma.companyUser.findUnique({
    where: { companyId_userId: { companyId: company.id, userId: session.userId } },
    include: { role: { select: { name: true } } },
  });
  if (!membership?.isActive || membership.role.name !== "Owner") redirect("/home");

  const employees = await prisma.companyUser.findMany({
    where: { companyId: company.id, role: { name: { startsWith: "Karyawan" } } },
    include: {
      user: { select: { id: true, name: true, email: true, createdAt: true } },
      role: { select: { name: true, permissions: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return (
    <AppShell companyName={company.name} userName={session.name} isDemo={company.isDemo}>
      <EmployeesClient initialEmployees={employees.map((entry) => ({
        membershipId: entry.id,
        isActive: entry.isActive,
        createdAt: entry.createdAt.toISOString(),
        roleName: entry.role.name,
        permissions: { ...DEFAULT_EMPLOYEE_PERMISSIONS, ...parsePermissionMap(entry.role.permissions) },
        salesChannels: parseEmployeeSalesChannels(entry.role.permissions),
        user: { id: entry.user.id, name: entry.user.name, email: entry.user.email },
      }))} />
    </AppShell>
  );
}
