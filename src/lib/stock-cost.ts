import { prisma } from "@/lib/prisma";

export interface StockCostMovement {
  id: string;
  warehouseId: string;
  productId: string;
  sourceType: string;
  qtyIn: unknown;
  qtyOut: unknown;
  unitCost: unknown;
}

export function stockCostKey(warehouseId: string, productId: string) {
  return `${warehouseId}\u0000${productId}`;
}

/**
 * Replay riwayat StockMovement (urut movementDate asc, id asc) untuk
 * mendapatkan qty & avgCost (weighted average) terakhir per gudang+produk.
 *
 * Aturan per movement masuk (qtyIn > 0) — dipakai bersama oleh
 * invoice-delete dan rebuild setelah edit faktur pembelian:
 * - PURCHASE / TRANSFER / ADJUSTMENT: weighted average
 *   (qtyLama*avgLama + qtyIn*unitCost) / qtyBaru, atau unitCost bila
 *   qtyBaru <= 0 (stok sebelumnya negatif/habis).
 * Movement keluar (qtyOut > 0) hanya mengurangi qty; avgCost tidak berubah.
 */
export function replayStockAvgCosts(
  movements: ReadonlyArray<StockCostMovement>,
  excludeIds?: ReadonlySet<string>,
): Map<string, { qty: number; avgCost: number }> {
  const states = new Map<string, { qty: number; avgCost: number }>();
  for (const movement of movements) {
    if (excludeIds?.has(movement.id)) continue;
    const key = stockCostKey(movement.warehouseId, movement.productId);
    const state = states.get(key) ?? { qty: 0, avgCost: 0 };
    const qtyIn = Number(movement.qtyIn);
    const qtyOut = Number(movement.qtyOut);
    const unitCost = Number(movement.unitCost);
    if (qtyIn > 0) {
      const newQty = state.qty + qtyIn;
      state.avgCost =
        newQty > 0
          ? (state.qty * state.avgCost + qtyIn * unitCost) / newQty
          : unitCost;
      state.qty = newQty;
    }
    if (qtyOut > 0) state.qty -= qtyOut;
    states.set(key, state);
  }
  return states;
}

/**
 * Dari daftar movement PURCHASE yang SUDAH terurut terbaru -> terlama,
 * ambil unitCost > 0 pertama per productId (harga pembelian terakhir
 * yang berharga, per satuan stok).
 */
export function pickLatestPurchaseCosts(
  movements: ReadonlyArray<{ productId: string; unitCost: unknown }>,
): Map<string, number> {
  const result = new Map<string, number>();
  for (const movement of movements) {
    if (result.has(movement.productId)) continue;
    const cost = Number(movement.unitCost) || 0;
    if (cost > 0) result.set(movement.productId, cost);
  }
  return result;
}

/**
 * Harga pembelian terakhir (unitCost StockMovement PURCHASE, per satuan
 * stok) untuk produk-produk di satu gudang. Dipakai sebagai fallback
 * biaya HPP di antara avgCost dan master buyPrice.
 */
export async function getLatestPurchaseCosts(
  warehouseId: string,
  productIds: ReadonlyArray<string>,
): Promise<Map<string, number>> {
  if (!warehouseId || productIds.length === 0) return new Map();
  const movements = await prisma.stockMovement.findMany({
    where: {
      warehouseId,
      productId: { in: [...productIds] },
      sourceType: "PURCHASE",
    },
    orderBy: [{ movementDate: "desc" }, { id: "desc" }],
    select: { productId: true, unitCost: true },
  });
  return pickLatestPurchaseCosts(movements);
}

/**
 * Bangun ulang WarehouseStock.avgCost untuk kelompok gudang+produk yang
 * diberikan dari seluruh riwayat StockMovement yang masih ada, lalu
 * simpan hasilnya. Qty tidak diubah — hanya avgCost.
 * Mengembalikan Map key -> avgCost baru untuk kelompok yang diperbarui.
 */
export async function rebuildWarehouseStockAvgCosts(
  groups: ReadonlyArray<{ warehouseId: string; productId: string }>,
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (groups.length === 0) return result;

  const uniqueGroups = [
    ...new Map(
      groups.map((g) => [stockCostKey(g.warehouseId, g.productId), g]),
    ).values(),
  ];

  const [allMovements, stockRows] = await Promise.all([
    prisma.stockMovement.findMany({
      where: {
        OR: uniqueGroups.map(({ warehouseId, productId }) => ({
          warehouseId,
          productId,
        })),
      },
      orderBy: [{ movementDate: "asc" }, { id: "asc" }],
      select: {
        id: true,
        warehouseId: true,
        productId: true,
        sourceType: true,
        qtyIn: true,
        qtyOut: true,
        unitCost: true,
      },
    }),
    prisma.warehouseStock.findMany({
      where: {
        OR: uniqueGroups.map(({ warehouseId, productId }) => ({
          warehouseId,
          productId,
        })),
      },
      select: { warehouseId: true, productId: true, qtyOnHand: true, avgCost: true },
    }),
  ]);

  const states = replayStockAvgCosts(allMovements);
  const stockByKey = new Map(
    stockRows.map((row) => [stockCostKey(row.warehouseId, row.productId), row]),
  );

  for (const group of uniqueGroups) {
    const key = stockCostKey(group.warehouseId, group.productId);
    const state = states.get(key);
    const currentStock = stockByKey.get(key);
    if (!currentStock) continue;
    // Sama seperti invoice-delete: tanpa riwayat movement yang tersisa,
    // avgCost hanya di-nol-kan bila qty juga habis; selain itu pertahankan.
    const avgCost = state
      ? state.avgCost
      : Number(currentStock.qtyOnHand) <= 0.000001
        ? 0
        : Number(currentStock.avgCost);
    result.set(key, avgCost);
    await prisma.warehouseStock.updateMany({
      where: { warehouseId: group.warehouseId, productId: group.productId },
      data: { avgCost },
    });
  }
  return result;
}
