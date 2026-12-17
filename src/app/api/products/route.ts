import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const products = await prisma.product.findMany({
      where: { companyId: session.companyId },
      orderBy: { name: "asc" },
      take: 500,
      include: { category: { select: { id: true, name: true } } },
    });

    return NextResponse.json({ products: products.map(p => ({ ...p, buyPrice: Number(p.buyPrice), sellPrice: Number(p.sellPrice) })) });
  } catch (err) {
    console.error("[GET /api/products]", err);
    return NextResponse.json({ error: "Gagal mengambil data produk." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const {
      sku,
      name,
      type,
      unit,
      buyPrice,
      sellPrice,
      categoryId,
      trackInventory,
      barcode,
      isPurchased,
      isSold,
      purchaseAccountId,
      salesAccountId,
    } = body;
    if (!sku || !name) return NextResponse.json({ error: "SKU dan nama produk wajib diisi." }, { status: 400 });
    const purchased = isPurchased !== false;
    const sold = isSold !== false;
    // Keduanya mati = resep dasar (mis. AYAM GEPREK POLOS): tidak dibeli,
    // tidak dijual, hanya jadi bahan sub-resep. Stoknya tidak dilacak —
    // yang terpotong bahan bakunya lewat resep menu yang memakainya.
    const isBaseRecipe = !purchased && !sold;

    const product = await prisma.product.create({
      data: {
        companyId: session.companyId,
        sku: String(sku).trim(),
        barcode: barcode || null,
        name: String(name).trim(),
        type: type || "goods",
        unit: unit || "pcs",
        buyPrice: purchased ? Number(buyPrice) || 0 : 0,
        sellPrice: sold ? Number(sellPrice) || 0 : 0,
        isPurchased: purchased,
        isSold: sold,
        purchaseAccountId: purchased ? purchaseAccountId || null : null,
        salesAccountId: sold ? salesAccountId || null : null,
        categoryId: categoryId || null,
        trackInventory: isBaseRecipe ? false : trackInventory !== false,
      },
    });

    // Create default stock if tracked
    if (product.trackInventory) {
      const warehouse = await prisma.warehouse.findFirst({
        where: { companyId: session.companyId, isDefault: true },
      });
      if (warehouse) {
        await prisma.warehouseStock.upsert({
          where: { warehouseId_productId: { warehouseId: warehouse.id, productId: product.id } },
          update: {},
          create: { warehouseId: warehouse.id, productId: product.id, qtyOnHand: 0, avgCost: Number(buyPrice) || 0 },
        });
      }
    }

    return NextResponse.json({ product }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error && err.message.includes("Unique") ? "SKU sudah digunakan." : "Gagal menambah produk.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
