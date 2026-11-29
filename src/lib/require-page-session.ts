import { redirect } from "next/navigation";
import { readSessionCookie } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function requirePageSession() {
  const session = await readSessionCookie();
  if (!session) redirect("/login");

  const [membership, company] = await Promise.all([
    prisma.companyUser.findUnique({
      where: { companyId_userId: { companyId: session.companyId, userId: session.userId } },
      select: { isActive: true, role: { select: { name: true } } },
    }),
    prisma.company.findUnique({
      where: { id: session.companyId },
    }),
  ]);

  if (!membership?.isActive || !company) redirect("/login");

  const isOwner = membership.role?.name === "Owner";
  return { session, company, isOwner };
}
