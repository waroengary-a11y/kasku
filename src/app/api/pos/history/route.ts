import { NextResponse } from "next/server";
import { readIdChunks } from "@/lib/d1-batch";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { hasPagePermission, parseEmployeeSalesChannels } from "@/lib/permissions";
import { CHANNEL_IDS } from "@/lib/channel-settings";
import { getOwnActiveShift } from "@/lib/pos-shift";
import { voidEligibility } from "@/lib/pos-void-core";
import { paymentEditEligibility } from "@/lib/pos-payment-edit-core";

export async function GET() {
  try {
    const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });
  // Role + permissions sudah dibaca sekali di getSession (P1-5): tanpa query ulang.
  if (!session.isActive) return NextResponse.json({ error: "Akun tidak aktif." }, { status: 403 });
  const isOwner = session.roleName === "Owner";
  if (!isOwner && !hasPagePermission(session.permissions, "pos")) {
    return NextResponse.json({ error: "Tidak memiliki akses Kasir POS." }, { status: 403 });
  }
  const allowed = isOwner ? [...CHANNEL_IDS] : parseEmployeeSalesChannels(session.permissions);
  const transactions = await prisma.posTransaction.findMany({
    where: {
      companyId: session.companyId,
      channelId: { in: allowed },
    },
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
      invoiceId: true,
      shiftId: true,
      cashierId: true,
      clientMutationId: true,
      invoice: { select: { invoiceNo: true } },
      itemsJson: true,
    },
    orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
    take: 100,
  });
  const voidedRows = await readIdChunks(transactions.map(t => t.id), ids =>
    prisma.auditLog.findMany({
      where: { companyId: session.companyId, auditableType: "PosTransaction", action: "VOID", auditableId: { in: ids } },
      select: { auditableId: true },
    })
  );
  const voidedIds = new Set(voidedRows.map((v: { auditableId: string }) => v.auditableId));
  // Server memutuskan tombol Batalkan Transaksi tampil atau tidak,
  // memakai shift aktif sebenarnya — state shift di client bisa basi
  // sehingga tombol hilang tanpa penjelasan (screenshot 1 Jan 2027).
  const ownShift = isOwner ? null : await getOwnActiveShift(session.companyId, session.userId);
  const activeShiftId = ownShift?.status === "OPEN" ? ownShift.id : null;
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
      invoiceId: transaction.invoiceId,
      shiftId: transaction.shiftId,
      cashierId: transaction.cashierId,
      invoiceNo: transaction.invoice?.invoiceNo ?? null,
      voided: voidedIds.has(transaction.id),
      ...voidEligibility({
        actor: {
          userId: session.userId,
          isOwner,
          hasPosPermission: hasPagePermission(session.permissions, "pos"),
        },
        transaction: {
          cashierId: transaction.cashierId,
          shiftId: transaction.shiftId,
          channelId: transaction.channelId,
          clientMutationId: transaction.clientMutationId,
        },
        activeShiftId,
      }),
      ...(voidedIds.has(transaction.id)
        ? { canEditPayment: false, editPaymentReason: "Transaksi sudah dibatalkan, pembayarannya tidak bisa diedit." }
        : paymentEditEligibility({
            actor: {
              userId: session.userId,
              isOwner,
              hasPosPermission: hasPagePermission(session.permissions, "pos"),
            },
            transaction: {
              cashierId: transaction.cashierId,
              shiftId: transaction.shiftId,
              channelId: transaction.channelId,
              clientMutationId: transaction.clientMutationId,
            },
            activeShiftId,
          })),
      items,
    };
  }) });
  } catch (err) {
    console.error("[GET /api/pos/history]", err);
    return NextResponse.json({ error: "Gagal mengambil riwayat transaksi." }, { status: 500 });
  }
}
