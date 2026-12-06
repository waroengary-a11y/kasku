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
  // GROUP BY di SQL TIDAK diterapkan: respons berisi array invoices
  // per vendor, yang tidak bisa direplikasi GROUP BY tanpa
  // mengubah bentuk/isi respons.
  const now = new Date();
  const startDate = startStr ? new Date(startStr) : new Date(now.getFullYear(), now.getMonth(), 1);
  const endDate = endStr
    ? new Date(`${endStr}T23:59:59.999Z`)
    : new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const dateFilter = { gte: startDate, lte: endDate };

  const invoices = await prisma.purchaseInvoice.findMany({
    where: {
      companyId,
      status: { not: "VOID" },
      ...(dateFilter ? { transDate: dateFilter } : {}),
    },
    include: {
      contact: { select: { id: true, name: true, companyName: true } },
      // items hanya dipakai untuk menjumlah qty (totalTransaksi).
      items: { select: { qty: true } },
    },
    orderBy: { transDate: "desc" },
    take: 500,
  });

  // Group by vendor (contact) — totalTransaksi = total kuantitas
  const vendorMap = new Map<
    string,
    {
      contactId: string;
      vendorName: string;
      companyName: string;
      totalTransaksi: number;
      nilaiPembelian: number;
      invoices: Array<{
        id: string;
        billNo: string;
        transDate: string;
        dueDate: string;
        status: string;
        grandTotal: number;
      }>;
    }
  >();

  for (const inv of invoices) {
    const key = inv.contactId;
    if (!vendorMap.has(key)) {
      vendorMap.set(key, {
        contactId: inv.contact.id,
        vendorName: inv.contact.name,
        companyName: inv.contact.companyName ?? "",
        totalTransaksi: 0,
        nilaiPembelian: 0,
        invoices: [],
      });
    }
    const entry = vendorMap.get(key)!;
    const invoiceQty = inv.items.reduce((s, it) => s + Number(it.qty), 0);
    entry.totalTransaksi += invoiceQty;
    entry.nilaiPembelian += Number(inv.grandTotal);
    entry.invoices.push({
      id: inv.id,
      billNo: inv.billNo,
      transDate: inv.transDate.toISOString(),
      dueDate: inv.dueDate.toISOString(),
      status: inv.status,
      grandTotal: Number(inv.grandTotal),
    });
  }

  const rows = Array.from(vendorMap.values()).sort(
    (a, b) => b.nilaiPembelian - a.nilaiPembelian
  );

  return NextResponse.json({ rows });
  } catch (err) {
    console.error("[GET /api/reports/pembelian-per-vendor]", err);
    return NextResponse.json({ error: "Gagal mengambil laporan pembelian per vendor." }, { status: 500 });
  }
}
