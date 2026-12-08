import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createBalancedJournal, getNextDocNumber } from "@/lib/accounting";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { stockCostKey } from "@/lib/stock-cost";

export async function GET() {
  try {
    const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const companyId = session.companyId;

  const [stocks, movements, channelSettings, warehouse, products, latestPurchases] = await Promise.all([
    prisma.warehouseStock.findMany({
      where: { warehouse: { companyId }, product: { isPurchased: true } },
      include: {
        warehouse: { select: { id: true, code: true, name: true } },
        product: { select: { id: true, sku: true, name: true, unit: true, buyPrice: true, sellPrice: true } },
      },
      orderBy: [{ product: { name: "asc" } }],
      take: 200,
    }),
    prisma.stockMovement.findMany({
      where: { warehouse: { companyId } },
      include: {
        warehouse: { select: { id: true, name: true } },
        product: { select: { id: true, sku: true, name: true, unit: true } },
      },
      orderBy: { movementDate: "desc" },
      take: 50,
    }),
    getChannelSettings(companyId),
    prisma.warehouse.findFirst({
      where: { companyId },
      select: { id: true, name: true, isDefault: true },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    }),
    prisma.product.findMany({
      where: { companyId, isPurchased: true },
      select: { id: true, sku: true, name: true, unit: true, buyPrice: true },
      orderBy: { name: "asc" },
      take: 200,
    }),
    // Harga pembelian terakhir per gudang+produk (per satuan stok) —
    // biaya TURUNAN tampilan bila avgCost baris stok 0; DB tidak diubah.
    prisma.stockMovement.findMany({
      where: { sourceType: "PURCHASE", warehouse: { companyId } },
      orderBy: [{ movementDate: "desc" }, { id: "desc" }],
      select: { warehouseId: true, productId: true, unitCost: true },
    }),
  ]);

  const latestPurchaseByStock = new Map<string, number>();
  for (const m of latestPurchases) {
    const key = stockCostKey(m.warehouseId, m.productId);
    if (latestPurchaseByStock.has(key)) continue;
    const cost = Number(m.unitCost) || 0;
    if (cost > 0) latestPurchaseByStock.set(key, cost);
  }
  const displayAvgCost = (warehouseId: string, productId: string, avgCost: number) =>
    avgCost > 0 ? avgCost : (latestPurchaseByStock.get(stockCostKey(warehouseId, productId)) ?? 0);

  const recipes = channelSettings.recipes ?? {};
  const recipeProductIds = new Set(
    Object.keys(recipes).filter((id) => (recipes[id]?.length ?? 0) > 0),
  );
  const visibleStocks = stocks.filter((s) => !recipeProductIds.has(s.productId));

  // Ringkasan stok bahan baku di gudang utama untuk APK (dibaca langsung dari WarehouseStock).
  const stockMap = new Map<string, { qtyOnHand: number; avgCost: number }>();
  if (warehouse) {
    for (const s of stocks) {
      if (s.warehouseId === warehouse.id) {
        stockMap.set(s.productId, {
          qtyOnHand: Number(s.qtyOnHand),
          avgCost: displayAvgCost(s.warehouseId, s.productId, Number(s.avgCost)),
        });
      }
    }
  }

  const unitConversions = channelSettings.unitConversions ?? {};
  const minStocks = channelSettings.minStocks ?? {};
  const items = products
    .filter((p) => !recipeProductIds.has(p.id))
    .map((p) => {
      const conv = unitConversions[p.id];
      const stock = stockMap.get(p.id);
      return {
        productId: p.id,
        name: p.name,
        sku: p.sku,
        unit: conv?.stockUnit || p.unit,
        qtyOnHand: stock ? stock.qtyOnHand : 0,
        avgCost: stock ? stock.avgCost : Number(p.buyPrice),
        minStock: minStocks[p.id] ?? 0,
      };
    });

  return NextResponse.json({
    stocks: visibleStocks.map((s) => ({
      id: s.id,
      warehouseId: s.warehouseId,
      productId: s.productId,
      qtyOnHand: Number(s.qtyOnHand),
      avgCost: displayAvgCost(s.warehouseId, s.productId, Number(s.avgCost)),
      warehouse: s.warehouse,
      product: { ...s.product, buyPrice: Number(s.product.buyPrice), sellPrice: Number(s.product.sellPrice) },
    })),
    movements: movements.map((m) => ({
      id: m.id,
      sourceType: m.sourceType,
      qtyIn: Number(m.qtyIn),
      qtyOut: Number(m.qtyOut),
      unitCost: Number(m.unitCost),
      movementDate: m.movementDate,
      warehouse: m.warehouse,
      product: m.product,
    })),
    warehouse: warehouse
      ? { id: warehouse.id, name: warehouse.name, isDefault: warehouse.isDefault }
      : null,
    items,
  });
  } catch (err) {
    console.error("[GET /api/inventory]", err);
    return NextResponse.json({ error: "Gagal mengambil data inventori." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const { action } = body;

    if (action === "transfer") {
      const { fromWarehouseId, toWarehouseId, productId, qty } = body;
      const transferQty = Number(qty);
      if (!fromWarehouseId || !toWarehouseId || !productId || transferQty <= 0) {
        return NextResponse.json({ error: "Gudang asal, tujuan, produk, dan jumlah > 0 wajib diisi." }, { status: 400 });
      }
      if (fromWarehouseId === toWarehouseId) {
        return NextResponse.json({ error: "Gudang asal dan tujuan harus berbeda." }, { status: 400 });
      }

      const sourceStock = await prisma.warehouseStock.findUnique({
        where: { warehouseId_productId: { warehouseId: fromWarehouseId, productId } },
      });
      const unitCost = sourceStock ? Number(sourceStock.avgCost) : 0;

      await prisma.warehouseStock.upsert({
        where: { warehouseId_productId: { warehouseId: fromWarehouseId, productId } },
        update: { qtyOnHand: { decrement: transferQty } },
        create: { warehouseId: fromWarehouseId, productId, qtyOnHand: -transferQty, avgCost: unitCost },
      });

      // avgCost tujuan dihitung ulang secara weighted average dengan
      // stok yang sudah ada di tujuan — bukan dipertahankan apa adanya:
      // (qtyTujuanLama*avgTujuanLama + qtyTransfer*avgAsal) / total.
      // Bila total akhir <= 0 (stok tujuan habis/negatif), pakai avgAsal
      // sebagai nilai baris berikutnya, meniru pola pembelian.
      const destStock = await prisma.warehouseStock.findUnique({
        where: { warehouseId_productId: { warehouseId: toWarehouseId, productId } },
      });
      const destQty = destStock ? Number(destStock.qtyOnHand) : 0;
      const destAvgCost = destStock ? Number(destStock.avgCost) : 0;
      const newDestQty = destQty + transferQty;
      const newDestAvgCost =
        newDestQty > 0
          ? (destQty * destAvgCost + transferQty * unitCost) / newDestQty
          : unitCost;

      await prisma.warehouseStock.upsert({
        where: { warehouseId_productId: { warehouseId: toWarehouseId, productId } },
        update: { qtyOnHand: { increment: transferQty }, avgCost: newDestAvgCost },
        create: { warehouseId: toWarehouseId, productId, qtyOnHand: transferQty, avgCost: unitCost },
      });

      await prisma.stockMovement.createMany({
        data: [
          { warehouseId: fromWarehouseId, productId, sourceType: "TRANSFER", qtyOut: transferQty, unitCost },
          { warehouseId: toWarehouseId, productId, sourceType: "TRANSFER", qtyIn: transferQty, unitCost },
        ],
      });

      return NextResponse.json({ ok: true }, { status: 201 });
    }

    // Default: Stock Adjustment (Penyesuaian Stok / Opname)
    const { warehouseId, productId, newQty, unitCost, transDate, memo } = body;
    if (!warehouseId || !productId || newQty === undefined) {
      return NextResponse.json({ error: "Gudang, produk, dan stok baru wajib diisi." }, { status: 400 });
    }

    const existing = await prisma.warehouseStock.findUnique({
      where: { warehouseId_productId: { warehouseId, productId } },
    });
    const currentQty = existing ? Number(existing.qtyOnHand) : 0;
    const targetQty = Number(newQty);
    const diff = targetQty - currentQty;

    if (diff === 0) {
      return NextResponse.json({ error: "Stok baru sama dengan stok saat ini." }, { status: 400 });
    }

    const product = await prisma.product.findUnique({ where: { id: productId } });
    const prevAvgCost = existing ? Number(existing.avgCost) : 0;
    // `cost` adalah biaya valuasi untuk selisih opname ini saja (jurnal
    // dan unitCost movement), BUKAN avgCost baru untuk seluruh stok.
    const cost = Number(unitCost) || (existing ? prevAvgCost : Number(product?.buyPrice || 0));
    const valueChange = Math.abs(diff) * cost;

    // avgCost baru:
    // - Stok bertambah (diff > 0): weighted average antara stok lama dan
    //   qty masuk pada `cost` — (qtyLama*avgLama + diff*cost) / qtyBaru.
    // - Stok berkurang (diff < 0): avgCost tetap avg lama; `cost` hanya
    //   dipakai untuk valuasi jurnal selisih di bawah.
    const newAvgCost =
      diff > 0
        ? targetQty > 0
          ? (currentQty * prevAvgCost + diff * cost) / targetQty
          : cost
        : existing
          ? prevAvgCost
          : cost;

    await prisma.warehouseStock.upsert({
      where: { warehouseId_productId: { warehouseId, productId } },
      update: { qtyOnHand: targetQty, avgCost: newAvgCost },
      create: { warehouseId, productId, qtyOnHand: targetQty, avgCost: newAvgCost },
    });

    await prisma.stockMovement.create({
      data: {
        warehouseId,
        productId,
        sourceType: "ADJUSTMENT",
        qtyIn: diff > 0 ? diff : 0,
        qtyOut: diff < 0 ? Math.abs(diff) : 0,
        unitCost: cost,
        movementDate: transDate ? new Date(transDate) : new Date(),
      },
    });

    // Post accounting journal if valueChange > 0
    if (valueChange > 0) {
      const invMap = await prisma.accountMapping.findUnique({
        where: { companyId_mappingKey: { companyId: session.companyId, mappingKey: "default_inventory" } },
      });
      const cogsMap = await prisma.accountMapping.findUnique({
        where: { companyId_mappingKey: { companyId: session.companyId, mappingKey: "default_cogs" } },
      });
      if (invMap && cogsMap) {
        const docNo = await getNextDocNumber(session.companyId, "JRN");
        await createBalancedJournal({
          companyId: session.companyId,
          entryNo: docNo,
          transDate: transDate ? new Date(transDate) : new Date(),
          memo: memo || `Penyesuaian Stok ${product?.name || ""}`,
          sourceType: "ADJUSTMENT",
          lines:
            diff > 0
              ? [
                  { accountId: invMap.accountId, debit: valueChange, credit: 0, description: `Tambah stok ${product?.name}` },
                  { accountId: cogsMap.accountId, debit: 0, credit: valueChange, description: `Selisih opname ${product?.name}` },
                ]
              : [
                  { accountId: cogsMap.accountId, debit: valueChange, credit: 0, description: `Susut/opname ${product?.name}` },
                  { accountId: invMap.accountId, debit: 0, credit: valueChange, description: `Kurang stok ${product?.name}` },
                ],
        });
      }
    }

    return NextResponse.json({ ok: true, diff }, { status: 201 });
  } catch (err: unknown) {
    console.error("Inventory POST error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal memproses inventori." },
      { status: 400 }
    );
  }
}
