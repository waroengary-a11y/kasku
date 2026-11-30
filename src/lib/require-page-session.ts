import { redirect } from "next/navigation";
import { readSessionCookie } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getFirstAllowedPage, hasPagePermission, type PagePermission } from "@/lib/permissions";

export async function requirePageSession(permission?: PagePermission) {
  const session = await readSessionCookie();
  if (!session) redirect("/login");

  const [membership, company] = await Promise.all([
    prisma.companyUser.findUnique({
      where: { companyId_userId: { companyId: session.companyId, userId: session.userId } },
      select: { isActive: true, role: { select: { name: true, permissions: true } } },
    }),
    prisma.company.findUnique({
      where: { id: session.companyId },
    }),
  ]);

  if (!membership?.isActive || !company) redirect("/login");

  const isOwner = membership.role?.name === "Owner";
  if (permission && !isOwner && !hasPagePermission(membership.role?.permissions, permission)) {
    redirect(getFirstAllowedPage(membership.role?.permissions));
  }
  return { session, company, isOwner, permissions: membership.role?.permissions || "{}" };
}
