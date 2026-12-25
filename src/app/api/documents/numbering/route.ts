import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPagePermission, type PagePermission } from "@/lib/permissions";
import { flowSession } from "@/lib/flow-session";
import { FlowError, updateFlowNumbering } from "@/lib/document-flow";
import { prisma } from "@/lib/prisma";

// Gear penomoran: dokumen alur (kind) + Tagihan Penjualan (INV),
// Tagihan Pembelian (BILL), Biaya (EXP). Prefix + jumlah digit
// untuk nomor berikutnya; dokumen lama tidak berubah nomornya.

const SEQ_PERMISSION: Record<string, PagePermission> = {
  INV: "sales",
  BILL: "purchases",
  EXP: "expenses",
};

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      kind?: string;
      docType?: string;
      prefix: string;
      padding: number;
    };
    if (body.docType && SEQ_PERMISSION[body.docType]) {
      const session = await getSession();
      if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      if (
        session.roleName !== "Owner" &&
        !hasPagePermission(session.permissions, SEQ_PERMISSION[body.docType])
      ) {
        return NextResponse.json({ error: "Tidak memiliki akses halaman ini." }, { status: 403 });
      }
      const prefix = (body.prefix || "").trim().slice(0, 20);
      if (!prefix) return NextResponse.json({ error: "Awalan nomor wajib diisi." }, { status: 400 });
      const padding = Math.min(10, Math.max(1, Math.round(Number(body.padding)) || 4));
      const seq = await prisma.numberSequence.upsert({
        where: { companyId_docType: { companyId: session.companyId, docType: body.docType } },
        update: { prefix, padding },
        create: {
          companyId: session.companyId,
          docType: body.docType,
          prefix,
          nextNumber: 1,
          padding,
        },
      });
      return NextResponse.json({
        nextNo: `${seq.prefix}${String(seq.nextNumber).padStart(seq.padding, "0")}`,
      });
    }
    const auth = await flowSession(body.kind || "");
    if (!("session" in auth)) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const nextNo = await updateFlowNumbering(
      auth.session.companyId,
      auth.kind,
      body.prefix || "",
      Number(body.padding) || 4,
    );
    return NextResponse.json({ nextNo });
  } catch (err) {
    const status = err instanceof FlowError ? err.status : 400;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menyimpan penomoran." },
      { status },
    );
  }
}
