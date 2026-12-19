import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getProductImagesBucket } from "@/lib/product-images";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = await req.json();

  const existing = await prisma.product.findFirst({ where: { id, companyId: session.companyId } });
  if (!existing) return NextResponse.json({ error: "Produk tidak ditemukan." }, { status: 404 });

  const purchased = body.isPurchased !== undefined ? Boolean(body.isPurchased) : existing.isPurchased;
  const sold = body.isSold !== undefined ? Boolean(body.isSold) : existing.isSold;
  // Keduanya mati = resep dasar (mis. AYAM GEPREK POLOS): tidak dibeli,
  // tidak dijual, hanya jadi bahan sub-resep; stoknya tidak dilacak.
  const isBaseRecipe = !purchased && !sold;

  const next = {
    sku: body.sku !== undefined ? String(body.sku).trim() : existing.sku,
    barcode: body.barcode !== undefined ? body.barcode || null : existing.barcode,
    name: body.name !== undefined ? String(body.name).trim() : existing.name,
    type: body.type ?? existing.type,
    unit: body.unit ?? existing.unit,
    buyPrice: purchased ? (body.buyPrice !== undefined ? Number(body.buyPrice) : Number(existing.buyPrice)) : 0,
    sellPrice: sold ? (body.sellPrice !== undefined ? Number(body.sellPrice) : Number(existing.sellPrice)) : 0,
    isPurchased: purchased,
    isSold: sold,
    purchaseAccountId: purchased
      ? body.purchaseAccountId !== undefined
        ? body.purchaseAccountId || null
        : existing.purchaseAccountId
      : null,
    salesAccountId: sold
      ? body.salesAccountId !== undefined
        ? body.salesAccountId || null
        : existing.salesAccountId
      : null,
    categoryId: body.categoryId !== undefined ? body.categoryId || null : existing.categoryId,
    trackInventory: isBaseRecipe
      ? false
      : body.trackInventory !== undefined
        ? Boolean(body.trackInventory)
        : existing.trackInventory,
  };
  // Tulis hanya kolom yang berubah (hemat rows-written D1):
  // update semua kolom ikut menulis ulang entri index
  // (companyId+isSold+name, companyId+isPurchased+name,
  // companyId+sku) walau yang berubah cuma sellPrice dari Pusat
  // Harga. PATCH tanpa perubahan nyata tidak menulis apa pun.
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(next)) {
    const current = (existing as Record<string, unknown>)[key];
    const same =
      typeof value === "number" ? Number(current) === value : current === value;
    if (!same) data[key] = value;
  }
  const product =
    Object.keys(data).length === 0
      ? existing
      : await prisma.product.update({ where: { id }, data });

  return NextResponse.json({
    product: { ...product, buyPrice: Number(product.buyPrice), sellPrice: Number(product.sellPrice) },
  });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  const existing = await prisma.product.findFirst({ where: { id, companyId: session.companyId } });
  if (!existing) return NextResponse.json({ error: "Produk tidak ditemukan." }, { status: 404 });

  const usedInSales = await prisma.salesInvoiceItem.count({ where: { productId: id } });
  const usedInPurchases = await prisma.purchaseInvoiceItem.count({ where: { productId: id } });
  if (usedInSales > 0 || usedInPurchases > 0) {
    return NextResponse.json({ error: "Produk sudah dipakai di transaksi, tidak dapat dihapus." }, { status: 400 });
  }

  if (existing.imageKey) {
    const bucket = await getProductImagesBucket();
    if (!bucket) return NextResponse.json({ error: "Foto produk belum dapat dihapus karena R2 tidak tersedia." }, { status: 503 });
    await bucket.delete(existing.imageKey);
  }

  await prisma.product.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
