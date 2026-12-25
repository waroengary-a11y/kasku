import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { hasPagePermission } from "@/lib/permissions";
import { createBalancedJournal, getNextDocNumber } from "@/lib/accounting";
import { getChannelSettings } from "@/lib/channel-settings-server";
import { getLatestPurchaseCostsByStock, stockCostKey } from "@/lib/stock-cost";
import { resolveStockUnitCost } from "@/lib/recipe-expansion";
import { weightedAvgAfterIncrease } from "@/lib/inventory-summary-core";
import {
  computeOpnameLines,
  ensureOpnameTables,
  opnameJournalLines,
  type OpnameLineInput,
} from "@/lib/stock-opname";

// Input Stok Real / Stock Opname. Izin owner atau permission
// inventory; kasir tanpa permission inventory tidak bisa.
// Hemat D1: GET satu bootstrap (produk+stok+riwayat), POST satu
// batch hanya baris berubah, tanpa polling.

async function requireOpnameSession() {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (session.roleName !== "Owner" && !hasPagePermission(session.permissions, "inventory")) {
    return {
      error: NextResponse.json(
        { error: "Input stok real hanya untuk owner / yang punya izin Inventori." },
        { status: 403 },
      ),
    };
  }
  return { session };
}

async function loadItems(companyId: string, warehouseId: string, q: string, categoryId: string) {
  const [products, stocks, channelSettings, latestPurchases] = await Promise.all([
    prisma.product.findMany({
      where: {
        companyId,
        isPurchased: true,
        trackInventory: true,
        ...(categoryId ? { categoryId } : {}),
        ...(q
          ? { OR: [{ name: { contains: q } }, { sku: { contains: q } }] }
          : {}),
      },
      select: {
        id: true, sku: true, name: true, unit: true, buyPrice: true,
        category: { select: { id: true, name: true } },
      },
      orderBy: { name: "asc" },
      take: 500,
    }),
    prisma.warehouseStock.findMany({
      where: { warehouseId },
      select: { productId: true, qtyOnHand: true, avgCost: true },
    }),
    getChannelSettings(companyId),
    getLatestPurchaseCostsByStock(companyId),
  ]);
  const stockMap = new Map(stocks.map((s: { productId: string; qtyOnHand: unknown; avgCost: unknown }) => [s.productId, s]));
  const recipeIds = new Set(
    Object.keys(channelSettings.recipes ?? {}).filter(
      (id) => (channelSettings.recipes?.[id]?.length ?? 0) > 0,
    ),
  );
  return products
    .filter((p: { id: string }) => !recipeIds.has(p.id))
    .map((p: { id: string; sku: string; name: string; unit: string; buyPrice: unknown; category: { name: string } | null }) => {
      const stock = stockMap.get(p.id) as { qtyOnHand: unknown; avgCost: unknown } | undefined;
      const conv = channelSettings.unitConversions?.[p.id];
      return {
        productId: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category?.name ?? "",
        unit: conv?.stockUnit || p.unit,
        systemQty: stock ? Number(stock.qtyOnHand) : 0,
        unitCost: resolveStockUnitCost({
          avgCost: stock ? Number(stock.avgCost) : 0,
          latestPurchaseCost: latestPurchases.get(stockCostKey(warehouseId, p.id)),
          buyPrice: Number(p.buyPrice),
          conversionFactor: conv?.conversionFactor,
        }),
      };
    });
}

export async function GET(req: Request) {
  const auth = await requireOpnameSession();
  if ("error" in auth) return auth.error;
  const session = auth.session;
  try {
    await ensureOpnameTables();
    const url = new URL(req.url);
    const detailId = url.searchParams.get("id");
    if (detailId) {
      const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM "stock_opnames" WHERE "id" = ? AND "companyId" = ? LIMIT 1`,
        detailId,
        session.companyId,
      );
      if (!rows[0]) return NextResponse.json({ error: "Riwayat opname tidak ditemukan." }, { status: 404 });
      const items = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM "stock_opname_items" WHERE "opnameId" = ? ORDER BY "productName" ASC`,
        detailId,
      );
      return NextResponse.json({ opname: rows[0], items });
    }

    const warehouses = await prisma.warehouse.findMany({
      where: { companyId: session.companyId },
      select: { id: true, code: true, name: true, isDefault: true },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    });
    const warehouseId = url.searchParams.get("warehouseId") || warehouses[0]?.id || "";
    const [items, categories, history] = await Promise.all([
      warehouseId
        ? loadItems(session.companyId, warehouseId, url.searchParams.get("q") ?? "", url.searchParams.get("categoryId") ?? "")
        : Promise.resolve([]),
      prisma.productCategory.findMany({
        where: { companyId: session.companyId },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT o.*, w."name" AS "warehouseName" FROM "stock_opnames" o
         LEFT JOIN "Warehouse" w ON w."id" = o."warehouseId"
         WHERE o."companyId" = ? ORDER BY o."createdAt" DESC LIMIT 30`,
        session.companyId,
      ),
    ]);
    return NextResponse.json({ warehouses, warehouseId, items, categories, history });
  } catch (err) {
    console.error("[GET /api/inventory/opname]", err);
    return NextResponse.json({ error: "Gagal mengambil data opname." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const auth = await requireOpnameSession();
  if ("error" in auth) return auth.error;
  const session = auth.session;
  try {
    await ensureOpnameTables();
    const body = (await req.json()) as { warehouseId?: string; lines?: OpnameLineInput[] };
    const warehouseId = String(body.warehouseId ?? "");
    const inputs = Array.isArray(body.lines) ? body.lines : [];
    if (!warehouseId || inputs.length === 0) {
      return NextResponse.json({ error: "Gudang dan baris stok real wajib diisi." }, { status: 400 });
    }
    const warehouse = await prisma.warehouse.findFirst({
      where: { id: warehouseId, companyId: session.companyId },
      select: { id: true, name: true },
    });
    if (!warehouse) return NextResponse.json({ error: "Gudang tidak ditemukan." }, { status: 404 });

    const items = await loadItems(session.companyId, warehouseId, "", "");
    const byId = new Map(items.map((i: { productId: string }) => [i.productId, i]));
    const lines = computeOpnameLines(
      inputs,
      new Map(items.map((i: { productId: string; systemQty: number; unitCost: number }) => [i.productId, { qty: i.systemQty, unitCost: i.unitCost }])),
    );
    if (lines.length === 0) {
      return NextResponse.json({ error: "Tidak ada selisih, stok real sama dengan stok sistem." }, { status: 400 });
    }

    const now = new Date();
    const opnameId = `opn_${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const docNo = await getNextDocNumber(session.companyId, "OPN");
    const totalDiffValue = lines.reduce((s, l) => s + l.diffValue, 0);

    // Jurnal seimbang persediaan vs selisih stok/HPP penyesuaian.
    let journalEntryId: string | null = null;
    const [invMap, cogsMap] = await Promise.all([
      prisma.accountMapping.findUnique({
        where: { companyId_mappingKey: { companyId: session.companyId, mappingKey: "default_inventory" } },
      }),
      prisma.accountMapping.findUnique({
        where: { companyId_mappingKey: { companyId: session.companyId, mappingKey: "default_cogs" } },
      }),
    ]);
    if (invMap && cogsMap) {
      const journalLines = opnameJournalLines(lines, invMap.accountId, cogsMap.accountId);
      if (journalLines.length >= 2) {
        const entry = await createBalancedJournal({
          companyId: session.companyId,
          entryNo: await getNextDocNumber(session.companyId, "JRN"),
          transDate: now,
          memo: `Stock Opname ${docNo} ${warehouse.name}`,
          sourceType: "ADJUSTMENT",
          sourceId: opnameId,
          lines: journalLines,
        });
        journalEntryId = entry.id;
      }
    }

    // Satu batch: stok, pergerakan, riwayat. D1 tanpa interactive
    // transaction, urutan sekuensial pola document-create.
    for (const line of lines) {
      const item = byId.get(line.productId) as { name: string; unit: string };
      const existing = await prisma.warehouseStock.findUnique({
        where: { warehouseId_productId: { warehouseId, productId: line.productId } },
        select: { avgCost: true },
      });
      const prevAvg = existing ? Number(existing.avgCost) : 0;
      // HPP per satuan stok; stok sistem negatif tidak menimbang.
      const newAvg =
        line.diffQty > 0
          ? weightedAvgAfterIncrease(line.systemQty, prevAvg, line.diffQty, line.unitCost)
          : prevAvg || line.unitCost;
      await prisma.warehouseStock.upsert({
        where: { warehouseId_productId: { warehouseId, productId: line.productId } },
        update: { qtyOnHand: line.realQty, avgCost: newAvg },
        create: { warehouseId, productId: line.productId, qtyOnHand: line.realQty, avgCost: newAvg },
      });
      await prisma.stockMovement.create({
        data: {
          warehouseId,
          productId: line.productId,
          sourceType: "ADJUSTMENT",
          sourceId: opnameId,
          qtyIn: line.diffQty > 0 ? line.diffQty : 0,
          qtyOut: line.diffQty < 0 ? Math.abs(line.diffQty) : 0,
          unitCost: line.unitCost,
          movementDate: now,
        },
      });
    }

    await prisma.$executeRawUnsafe(
      `INSERT INTO "stock_opnames" ("id","companyId","warehouseId","docNo","createdById","createdByName","totalDiffValue","lineCount","journalEntryId","createdAt")
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      opnameId, session.companyId, warehouseId, docNo, session.userId, session.name,
      totalDiffValue, lines.length, journalEntryId, now.toISOString(),
    );
    for (const line of lines) {
      const item = byId.get(line.productId) as { name: string; unit: string };
      await prisma.$executeRawUnsafe(
        `INSERT INTO "stock_opname_items" ("id","opnameId","productId","productName","unit","systemQty","realQty","diffQty","unitCost","diffValue","reason","note")
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        `${opnameId}_${line.productId}`, opnameId, line.productId, item.name, item.unit,
        line.systemQty, line.realQty, line.diffQty, line.unitCost, line.diffValue, line.reason, line.note,
      );
    }

    return NextResponse.json(
      { ok: true, id: opnameId, docNo, lineCount: lines.length, totalDiffValue, journalEntryId },
      { status: 201 },
    );
  } catch (err) {
    console.error("[POST /api/inventory/opname]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menyimpan opname." },
      { status: 400 },
    );
  }
}
