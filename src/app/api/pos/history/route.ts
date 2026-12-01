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
  const transactions = await prisma.posTransaction.findMany({
    where: { companyId: session.companyId, channelId: { in: allowed } },
    select: {
      id: true,
      transactionNo: true,
      transDate: true,
      subtotal: true,
      discountTotal: true,
      commissionAmount: true,
      fixedFeeAmount: true,
      deliverySubsidy: true,
      grandTotal: true,
      channelId: true,
      channelName: true,
      cashierName: true,
      contactName: true,
      paymentMethod: true,
      cashAccountName: true,
      notes: true,
      invoice: { select: { invoiceNo: true } },
      itemsJson: true,
    },
    orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
    take: 100,
  });
  return NextResponse.json({ transactions: transactions.map((transaction) => {
    let items: unknown[] = [];
    try {
      const parsed: unknown = JSON.parse(transaction.itemsJson);
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      items = [];
    }
    return {
      id: transaction.id,
      transactionNo: transaction.transactionNo,
      transDate: transaction.transDate.toISOString(),
      subtotal: Number(transaction.subtotal),
      discountTotal: Number(transaction.discountTotal),
      commissionAmount: Number(transaction.commissionAmount),
      fixedFeeAmount: Number(transaction.fixedFeeAmount),
      deliverySubsidy: Number(transaction.deliverySubsidy),
      grandTotal: Number(transaction.grandTotal),
      channelId: transaction.channelId,
      channelName: transaction.channelName,
      cashierName: transaction.cashierName,
      contactName: transaction.contactName,
      paymentMethod: transaction.paymentMethod,
      cashAccountName: transaction.cashAccountName,
      notes: transaction.notes,
      invoiceNo: transaction.invoice?.invoiceNo ?? null,
      items,
    };
  }) });
}
