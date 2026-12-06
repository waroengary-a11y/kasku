import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET(req: Request) {
  try {
    const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const startStr = searchParams.get("startDate");
  const endStr = searchParams.get("endDate");
  const companyId = session.companyId;

  // Default rentang: bulan berjalan (tanggal 1 s.d. hari ini, akhir hari).
  // Pemakai yang mengirim startDate/endDate sendiri tetap dihormati,
  // termasuk rentang di luar bulan berjalan. Web dan APK mengirim rentang
  // tahun berjalan secara default; default ini hanya berlaku bila
  // dipanggil tanpa parameter (mis. tanggal dikosongkan di klien).
  // GROUP BY di SQL TIDAK diterapkan: respons berisi array details
  // per baris item, yang tidak bisa direplikasi GROUP BY tanpa
  // mengubah bentuk/isi respons.
  const now = new Date();
  const startDate = startStr ? new Date(startStr) : new Date(now.getFullYear(), now.getMonth(), 1);
  const endDate = endStr
    ? new Date(`${endStr}T23:59:59.999Z`)
    : new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const dateFilter = { gte: startDate, lte: endDate };

  const items = await prisma.purchaseInvoiceItem.findMany({
    where: {
      purchaseInvoice: {
        companyId,
        status: { not: "VOID" },
        ...(dateFilter ? { transDate: dateFilter } : {}),
      },
    },
    include: {
      product: { select: { id: true, name: true, sku: true, unit: true } },
      purchaseInvoice: {
        select: {
          id: true,
          billNo: true,
          transDate: true,
          contact: { select: { name: true } },
        },
      },
    },
    take: 500,
  });

  // Group by product
  const productMap = new Map<
    string,
    {
      productId: string | null;
      productName: string;
      sku: string;
      unit: string;
      totalQty: number;
      totalNilai: number;
      details: Array<{
        billNo: string;
        transDate: string;
        vendorName: string;
        qty: number;
        unitCost: number;
        lineTotal: number;
      }>;
    }
  >();

  for (const item of items) {
    const key = item.productId ?? `_desc_${item.description}`;
    if (!productMap.has(key)) {
      productMap.set(key, {
        productId: item.productId,
        productName: item.product?.name ?? item.description,
        sku: item.product?.sku ?? "",
        unit: item.product?.unit ?? "pcs",
        totalQty: 0,
        totalNilai: 0,
        details: [],
      });
    }
    const entry = productMap.get(key)!;
    const qty = Number(item.qty);
    const lt = Number(item.lineTotal);
    entry.totalQty += qty;
    entry.totalNilai += lt;
    entry.details.push({
      billNo: item.purchaseInvoice.billNo,
      transDate: item.purchaseInvoice.transDate.toISOString(),
      vendorName: item.purchaseInvoice.contact.name,
      qty,
      unitCost: Number(item.unitCost),
      lineTotal: lt,
    });
  }

  const rows = Array.from(productMap.values()).sort(
    (a, b) => b.totalNilai - a.totalNilai
  );

  return NextResponse.json({ rows });
  } catch (err) {
    console.error("[GET /api/reports/pembelian-per-item]", err);
    return NextResponse.json({ error: "Gagal mengambil laporan pembelian per item." }, { status: 500 });
  }
}
