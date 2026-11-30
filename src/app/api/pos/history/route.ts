import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { hasPagePermission, parseEmployeeSalesChannels } from "@/lib/permissions";
import { CHANNEL_IDS } from "@/lib/channel-settings";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });
  const membership = await prisma.companyUser.findUnique({
    where: { companyId_userId: { companyId: session.companyId, userId: session.userId } },
    select: { isActive: true, role: { select: { name: true, permissions: true } } },
  });
  if (!membership?.isActive) return NextResponse.json({ error: "Akun tidak aktif." }, { status: 403 });
  const isOwner = membership.role.name === "Owner";
  if (!isOwner && !hasPagePermission(membership.role.permissions, "pos")) {
    return NextResponse.json({ error: "Tidak memiliki akses Kasir POS." }, { status: 403 });
  }
  const allowed = isOwner ? [...CHANNEL_IDS] : parseEmployeeSalesChannels(membership.role.permissions);
  const invoices = await prisma.salesInvoice.findMany({
    where: {
      companyId: session.companyId,
      OR: [{ notes: { contains: "Kasir" } }, { notes: { contains: "[REKAP:" } }],
    },
    select: {
      id: true,
      invoiceNo: true,
      transDate: true,
      grandTotal: true,
      status: true,
      notes: true,
      contact: { select: { name: true } },
    },
    orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
    take: 100,
  });
  const filtered = invoices.filter((invoice) => isOwner || allowed.some((channelId) => {
    if (channelId === "offline") return invoice.notes?.includes("Kasir Offline") || invoice.notes?.includes("Kasir Dine In");
    return invoice.notes?.includes(`[REKAP:${channelId}:`) || invoice.notes?.toLowerCase().includes(channelId);
  }));
  return NextResponse.json({ invoices: filtered.map(({ notes: _notes, contact, ...invoice }) => ({
    ...invoice,
    transDate: invoice.transDate.toISOString(),
    grandTotal: Number(invoice.grandTotal),
    contactName: contact.name,
  })) });
}
