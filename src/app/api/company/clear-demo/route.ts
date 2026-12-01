import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { executeD1Batch, getD1Database, prepareD1Statement } from "@/lib/d1-batch";

export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const d1 = getD1Database();
  if (d1) {
    await executeD1Batch(d1, [
      prepareD1Statement(d1, `DELETE FROM "JournalEntry" WHERE "companyId"=? AND "isDemoData"=1`, [session.companyId]),
      prepareD1Statement(d1, `DELETE FROM "Contact" WHERE "companyId"=? AND "isDemoData"=1`, [session.companyId]),
      prepareD1Statement(d1, `DELETE FROM "Product" WHERE "companyId"=? AND "isDemoData"=1`, [session.companyId]),
      prepareD1Statement(d1, `UPDATE "NumberSequence" SET "nextNumber"=1 WHERE "companyId"=? AND "docType"='JRN'`, [session.companyId]),
      prepareD1Statement(d1, `UPDATE "Company" SET "isDemo"=0 WHERE "id"=?`, [session.companyId]),
    ], "Gagal membersihkan data demo. Tidak ada data yang diubah.");
  } else {
    // Prisma transactions remain supported for the local SQLite adapter.
    await prisma.$transaction([
      prisma.journalEntry.deleteMany({
        where: { companyId: session.companyId, isDemoData: true },
      }),
      prisma.contact.deleteMany({
        where: { companyId: session.companyId, isDemoData: true },
      }),
      prisma.product.deleteMany({
        where: { companyId: session.companyId, isDemoData: true },
      }),
      prisma.numberSequence.updateMany({
        where: { companyId: session.companyId, docType: "JRN" },
        data: { nextNumber: 1 },
      }),
      prisma.company.update({
        where: { id: session.companyId },
        data: { isDemo: false },
      }),
    ]);
  }

  return NextResponse.json({ ok: true, message: "Data demo berhasil dihapus." });
}
