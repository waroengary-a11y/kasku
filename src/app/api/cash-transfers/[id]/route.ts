import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { canAccessCashBank, ensureCashBankTables } from "@/lib/cash-bank";

// Hapus transfer manual: owner atau permission cashBank.
// Transfer hasil setoran kasir TIDAK boleh dihapus (409) supaya
// log setor permanen.
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canAccessCashBank(session)) {
    return NextResponse.json({ error: "Tidak memiliki akses Kas & Bank." }, { status: 403 });
  }
  const { id } = await params;

  await ensureCashBankTables();
  const depositRows = (await prisma.$queryRawUnsafe(
    `SELECT "id" FROM "cash_deposits"
     WHERE "companyId" = ? AND "cashTransferId" = ? LIMIT 1`,
    session.companyId, id
  )) as Array<{ id: string }>;
  if (depositRows.length > 0) {
    return NextResponse.json(
      { error: "Transfer hasil setoran kasir tidak boleh dihapus." },
      { status: 409 }
    );
  }

  const transfer = await prisma.cashTransfer.findFirst({ where: { id, companyId: session.companyId } });
  if (!transfer) return NextResponse.json({ error: "Transfer tidak ditemukan." }, { status: 404 });

  if (transfer.journalEntryId) {
    await prisma.journalEntry.delete({ where: { id: transfer.journalEntryId } });
  }
  await prisma.cashTransfer.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
