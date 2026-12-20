import { cache } from "react";
import { redirect } from "next/navigation";
import { readSessionCookie } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getFirstAllowedPage, hasPagePermission, type PagePermission } from "@/lib/permissions";

// cache(): dedupe per request bila layout+page sama-sama memanggil.
export const requirePageSession = cache(async (permission?: PagePermission) => {
  const session = await readSessionCookie();
  if (!session) redirect("/login");

  const [membership, company] = await Promise.all([
    prisma.companyUser.findUnique({
      where: { companyId_userId: { companyId: session.companyId, userId: session.userId } },
      select: { isActive: true, role: { select: { name: true, permissions: true } } },
    }),
    // select eksplisit TANPA planTier: kolom itu blob JSON pengaturan
    // channel (bisa puluhan KB) yang dulu ikut terbaca di SETIAP
    // render halaman/prefetch padahal tidak dipakai halaman mana pun
    // dari objek ini (pengaturan channel dibaca getChannelSettings).
    prisma.company.findUnique({
      where: { id: session.companyId },
      select: {
        id: true,
        name: true,
        npwp: true,
        phone: true,
        email: true,
        address: true,
        currency: true,
        fiscalStartMonth: true,
        lockDate: true,
        isDemo: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
  ]);

  if (!membership?.isActive || !company) redirect("/login");

  const isOwner = membership.role?.name === "Owner";
  if (permission && !isOwner && !hasPagePermission(membership.role?.permissions, permission)) {
    redirect(getFirstAllowedPage(membership.role?.permissions));
  }
  return { session, company, isOwner, permissions: membership.role?.permissions || "{}" };
});
