import { prisma } from "@/lib/prisma";
import { ensureD1Indexes } from "./d1-indexes";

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
  await ensureD1Indexes();
  // Window function: hanya baris PURCHASE berharga (unitCost > 0)
  // terbaru per produk yang keluar dari D1. Dulu seluruh riwayat
  // PURCHASE produk-produk itu ditarik lalu dipilih di JS
  // (pickLatestPurchaseCosts) — hasil sama persis: urutan
  // movementDate desc, id desc, unitCost > 0 pertama per produk.
  const placeholders = productIds.map(() => "?").join(", ");
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT "productId", CAST("unitCost" AS REAL) AS "unitCost"
     FROM (
       SELECT
         "productId",
         "unitCost",
         ROW_NUMBER() OVER (
           PARTITION BY "productId"
           ORDER BY "movementDate" DESC, "id" DESC
         ) AS rn
       FROM "StockMovement"
       WHERE "warehouseId" = ?
         AND "sourceType" = 'PURCHASE'
         AND CAST("unitCost" AS REAL) > 0
         AND "productId" IN (${placeholders})
     )
     WHERE rn = 1`,
    warehouseId,
    ...productIds,
  )) as Array<{ productId: string; unitCost: number }>;
  return new Map(rows.map((r: { productId: string; unitCost: number }) => [r.productId, Number(r.unitCost) || 0]));
}

/**
 * Harga pembelian terakhir (unitCost > 0) per gudang+produk untuk
 * semua gudang satu company — versi hemat D1 dari findMany seluruh
 * StockMovement PURCHASE lalu ambil yang pertama per kunci di JS
 * (inventori page + GET /api/inventory). Kunci: stockCostKey.
 */
export async function getLatestPurchaseCostsByStock(
  companyId: string,
): Promise<Map<string, number>> {
  await ensureD1Indexes();
  const rows = await prisma.$queryRaw<
    Array<{ warehouseId: string; productId: string; unitCost: number }>
  >`
    SELECT "warehouseId", "productId", CAST("unitCost" AS REAL) AS "unitCost"
    FROM (
      SELECT
        sm."warehouseId" AS "warehouseId",
        sm."productId" AS "productId",
        sm."unitCost" AS "unitCost",
        ROW_NUMBER() OVER (
          PARTITION BY sm."warehouseId", sm."productId"
          ORDER BY sm."movementDate" DESC, sm."id" DESC
        ) AS rn
      FROM "StockMovement" sm
      JOIN "Warehouse" w ON w."id" = sm."warehouseId"
      WHERE sm."sourceType" = 'PURCHASE'
        AND CAST(sm."unitCost" AS REAL) > 0
        AND w."companyId" = ${companyId}
    )
    WHERE rn = 1
  `;
  return new Map(
    rows.map((r: { warehouseId: string; productId: string; unitCost: number }) => [stockCostKey(r.warehouseId, r.productId), Number(r.unitCost) || 0]),
  );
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
  const stockByKey = new Map<string, { qtyOnHand: unknown; avgCost: unknown }>(
    stockRows.map((row) => [stockCostKey(row.warehouseId, row.productId), row] as const),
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
    // Tulis hanya bila berubah (hemat rows-written D1): rebuild
    // sesudah edit faktur sering menghasilkan avgCost yang sama
    // persis untuk sebagian kelompok gudang+produk.
    if (Number(currentStock.avgCost) === avgCost) continue;
    await prisma.warehouseStock.updateMany({
      where: { warehouseId: group.warehouseId, productId: group.productId },
      data: { avgCost },
    });
  }
  return result;
}

/**
 * Harga pembelian terakhir (unitCost > 0) per produk untuk satu
 * company (semua gudang) — versi hemat D1 dari findMany seluruh
 * StockMovement PURCHASE + pickLatestPurchaseCosts (halaman
 * Konversi/Resep). Hasil sama persis.
 */
export async function getLatestPurchaseCostsByProduct(
  companyId: string,
): Promise<Map<string, number>> {
  await ensureD1Indexes();
  const rows = await prisma.$queryRaw<Array<{ productId: string; unitCost: number }>>`
    SELECT "productId", CAST("unitCost" AS REAL) AS "unitCost"
    FROM (
      SELECT
        sm."productId" AS "productId",
        sm."unitCost" AS "unitCost",
        ROW_NUMBER() OVER (
          PARTITION BY sm."productId"
          ORDER BY sm."movementDate" DESC, sm."id" DESC
        ) AS rn
      FROM "StockMovement" sm
      JOIN "Product" pr ON pr."id" = sm."productId"
      WHERE sm."sourceType" = 'PURCHASE'
        AND CAST(sm."unitCost" AS REAL) > 0
        AND pr."companyId" = ${companyId}
    )
    WHERE rn = 1
  `;
  return new Map(rows.map((r: { productId: string; unitCost: number }) => [r.productId, Number(r.unitCost) || 0]));
}

// Katalog menampilkan estimasi gabungan semua gudang. Checkout tetap
// menghitung biaya aktual dari gudang tempat stok dikeluarkan.
export async function getCatalogCosts(companyId: string) {
  const [rows, latest] = await Promise.all([
    prisma.warehouseStock.findMany({
      where: { warehouse: { companyId } },
      select: { productId: true, avgCost: true, qtyOnHand: true },
      orderBy: { warehouseId: "asc" },
    }),
    getLatestPurchaseCostsByProduct(companyId),
  ]);
  const stockAvgCosts: Record<string, number> = {};
  const quantities: Record<string, number> = {};
  for (const row of rows) {
    const cost = Number(row.avgCost);
    if (!(cost > 0)) continue;
    const id = row.productId;
    const qty = Math.max(0, Number(row.qtyOnHand));
    const total = quantities[id] || 0;
    if (qty > 0) {
      stockAvgCosts[id] = ((stockAvgCosts[id] || 0) * total + cost * qty) / (total + qty);
      quantities[id] = total + qty;
    } else if (!stockAvgCosts[id]) stockAvgCosts[id] = cost;
  }
  return { stockAvgCosts, latestPurchaseCosts: Object.fromEntries(latest) };
}
