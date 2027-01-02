import { prisma } from "@/lib/prisma";
import { ChannelSettingsPayload, DEFAULT_CHANNEL_SETTINGS } from "./channel-settings";
import { getD1Database, prepareD1Statement } from "./d1-batch";
export * from "./channel-settings";

const KEY_PREFIX = "ch_v2:";

// Cache blob mentah per isolate (TTL 60 detik): getChannelSettings
// dipanggil dari 24 tempat dan tiap panggilan membaca 1 baris Company
// (blob JSON besar) dari D1. Yang di-cache string mentahnya, parsing
// tetap per panggilan supaya objek hasil tidak berbagi referensi antar
// pemanggil. saveChannelSettings memperbarui cache isolate ini;
// isolate lain menyusul maks 60 detik.
const CACHE_TTL_MS = 60_000;
const rawCache = new Map<string, { raw: string; expiresAt: number }>();

export async function getChannelSettings(companyId: string): Promise<ChannelSettingsPayload> {
  let raw = "";
  const cached = rawCache.get(companyId);
  if (cached && cached.expiresAt > Date.now()) {
    raw = cached.raw;
  } else {
  try {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { planTier: true },
    });
    raw = company?.planTier ?? "";
    rawCache.set(companyId, { raw, expiresAt: Date.now() + CACHE_TTL_MS });
  } catch {
    // Kolom planTier belum ada di database (atau query gagal): pakai
    // pengaturan default supaya halaman Kasir + GET /api/channel-settings
    // tidak 500. Perbaikan permanen: migrasi D1 202612020004.
    return DEFAULT_CHANNEL_SETTINGS;
  }
  }
  return parseSettings(raw);
}

function parseSettings(raw: string, strict = false): ChannelSettingsPayload {
  if (!raw.startsWith(KEY_PREFIX)) {
    if (strict && /^[{\[]/.test(raw.trim())) throw new Error("Format pengaturan lama perlu ditinjau sebelum disimpan.");
    return DEFAULT_CHANNEL_SETTINGS;
  }

  try {
    const parsed = JSON.parse(raw.slice(KEY_PREFIX.length));
    if (strict && (!Array.isArray(parsed?.channels) || !Array.isArray(parsed?.schemes))) throw new Error();
    return {
      channels: Array.isArray(parsed.channels) && parsed.channels.length > 0 ? parsed.channels : DEFAULT_CHANNEL_SETTINGS.channels,
      schemes: Array.isArray(parsed.schemes) && parsed.schemes.length > 0 ? parsed.schemes : DEFAULT_CHANNEL_SETTINGS.schemes,
      productPrices: Array.isArray(parsed.productPrices) ? parsed.productPrices : [],
      promoPrograms: Array.isArray(parsed.promoPrograms) ? parsed.promoPrograms : [],
      strikePromos: typeof parsed.strikePromos === "object" && parsed.strikePromos ? parsed.strikePromos : {},
      upPrices: typeof parsed.upPrices === "object" && parsed.upPrices ? parsed.upPrices : {},
      productChannelVisibility: typeof parsed.productChannelVisibility === "object" && parsed.productChannelVisibility ? parsed.productChannelVisibility : {},
      variantGroups: Array.isArray(parsed.variantGroups) ? parsed.variantGroups : [],
      productVariants: typeof parsed.productVariants === "object" && parsed.productVariants ? parsed.productVariants : {},
      unitConversions: typeof parsed.unitConversions === "object" && parsed.unitConversions ? parsed.unitConversions : {},
      recipes: typeof parsed.recipes === "object" && parsed.recipes ? parsed.recipes : {},
      minStocks: typeof parsed.minStocks === "object" && parsed.minStocks ? parsed.minStocks : {},
      paymentAccountMappings: typeof parsed.paymentAccountMappings === "object" && parsed.paymentAccountMappings ? parsed.paymentAccountMappings : {},
    };
  } catch {
    if (strict) throw new Error("Pengaturan tersimpan tidak dapat dibaca. Penyimpanan dibatalkan.");
    return DEFAULT_CHANNEL_SETTINGS;
  }
}

export async function saveChannelSettings(companyId: string, settings: ChannelSettingsPayload) {
  const raw = KEY_PREFIX + JSON.stringify(settings);
  // Tulis hanya bila berubah (hemat rows-written D1): updateMany
  // bersyarat planTier <> raw — blob yang sama persis dengan isi
  // DB tidak menulis baris Company + updatedAt-nya. Simpan
  // berulang dari Pusat Harga / Resep / Konversi dengan isi sama
  // jadi 0 rows written. (Bukan shortcut cache isolate: isi DB
  // dari isolate lain tetap otoritatif.)
  const updated = await prisma.company.updateMany({
    where: { id: companyId, planTier: { not: raw } },
    data: { planTier: raw },
  });
  if (updated.count === 0) {
    // 0 baris = isi DB sudah sama, atau company tidak ada.
    // Yang kedua dulu melempar dari company.update — pertahankan.
    const exists = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    });
    if (!exists) throw new Error(`Company ${companyId} tidak ditemukan.`);
  }
  // Invalidasi + isi ulang cache isolate ini dengan nilai yang baru
  // saja ditulis, supaya pembacaan berikutnya tidak menunggu TTL.
  rawCache.set(companyId, { raw, expiresAt: Date.now() + CACHE_TTL_MS });
}

export type PriceChange = { id: string; before: number; after: number };

export class SettingsConflict extends Error {
  constructor() { super("Data telah berubah. Muat ulang halaman sebelum menyimpan lagi."); }
}

// Saat menulis, baca langsung dari database agar cache antar-Worker
// tidak mengembalikan versi lama atau default saat D1 gagal dibaca.
export async function readForUpdate(companyId: string) {
  const row = await prisma.company.findUniqueOrThrow({
    where: { id: companyId }, select: { planTier: true },
  });
  rawCache.delete(companyId);
  return { raw: row.planTier, settings: parseSettings(row.planTier, true) };
}

export async function commitSettings(
  companyId: string,
  previous: Awaited<ReturnType<typeof readForUpdate>>,
  settings: ChannelSettingsPayload,
  prices: PriceChange[],
) {
  const raw = KEY_PREFIX + JSON.stringify(settings);
  const old = previous.settings.unitConversions ?? {};
  const next = settings.unitConversions ?? {};
  const ratios: Record<string, number> = Object.create(null);
  for (const id of new Set([...Object.keys(old), ...Object.keys(next)])) {
    const ratio = (next[id]?.conversionFactor ?? 1) / (old[id]?.conversionFactor ?? 1);
    if (!Number.isFinite(ratio) || ratio <= 0) throw new Error("Faktor konversi tidak valid.");
    if (ratio !== 1) ratios[id] = ratio;
  }
  const rescale = Object.keys(ratios).length > 0;
  if (rescale && prices.length) throw new Error("Simpan konversi dan harga secara terpisah.");
  if (raw === previous.raw && !prices.length) return;

  // Semua pernyataan memakai parameter terikat. Batch D1 dan transaksi
  // SQLite lokal menjalankan pemeriksaan versi serta perubahan sebagai satu unit.
  const queries: { sql: string; args: (string | number)[] }[] = [];
  const current = 'EXISTS (SELECT 1 FROM "Company" WHERE "id" = ? AND "planTier" = ?)';
  if (rescale) {
    const args = [JSON.stringify(ratios), companyId, companyId, previous.raw];
    const filter = `"productId" = r.key AND "warehouseId" IN
      (SELECT "id" FROM "Warehouse" WHERE "companyId" = ?) AND ${current}`;
    queries.push({
      sql: `UPDATE "WarehouseStock" SET "qtyOnHand" = "qtyOnHand" * r.value,
        "avgCost" = CAST("avgCost" AS REAL) / r.value
        FROM json_each(?) AS r WHERE ${filter} AND ("qtyOnHand" <> 0 OR "avgCost" <> 0)`, args,
    }, {
      sql: `UPDATE "StockMovement" SET "unitCost" = CAST("unitCost" AS REAL) / r.value
        FROM json_each(?) AS r WHERE ${filter} AND "sourceType" = 'PURCHASE' AND "unitCost" <> 0`, args,
    });
  }

  const now = new Date().toISOString();
  const priceJson = JSON.stringify(prices);
  const input = `SELECT json_extract(value,'$.id') AS pid, json_extract(value,'$.before') AS oldPrice,
    json_extract(value,'$.after') AS newPrice FROM json_each(?)`;
  // Periksa seluruh daftar sebelum mengganti harga pertama. Halaman lama
  // tidak boleh mengubah sebagian menu bila satu harga sudah berubah.
  if (prices.length) queries.push({
    sql: `WITH requested AS MATERIALIZED (${input}),
      eligible AS MATERIALIZED (
        SELECT COUNT(*) AS n FROM requested r JOIN "Product" p ON p."id" = r.pid
        WHERE p."companyId" = ? AND p."isSold" = 1 AND CAST(p."sellPrice" AS REAL) = r.oldPrice
      )
      UPDATE "Product" SET "sellPrice" = r.newPrice, "updatedAt" = ?
      FROM requested r WHERE "id" = r.pid AND "companyId" = ?
        AND (SELECT n FROM eligible) = ? AND ${current}`,
    args: [priceJson, companyId, now, companyId, prices.length, companyId, previous.raw],
  });
  const verified = prices.length ? `AND (
    SELECT COUNT(*) FROM (${input}) r JOIN "Product" p ON p."id" = r.pid
    WHERE p."companyId" = ? AND p."isSold" = 1 AND CAST(p."sellPrice" AS REAL) = r.newPrice
  ) = ?` : "";
  queries.push({
    sql: `UPDATE "Company" SET "planTier" = ?, "updatedAt" = ?
      WHERE "id" = ? AND "planTier" = ? ${verified}`,
    args: [raw, now, companyId, previous.raw, ...(prices.length ? [priceJson, companyId, prices.length] : [])],
  });

  const db = getD1Database();
  if (db) {
    const results = await db.batch(queries.map(q => prepareD1Statement(db, q.sql, q.args)));
    if (results.some(r => r.success === false)) throw new Error("Perubahan tidak dapat disimpan.");
    if (results[results.length - 1].meta?.changes !== 1) throw new SettingsConflict();
  } else {
    await prisma.$transaction(async (tx) => {
      let changed = 0;
      for (const { sql, args } of queries) changed = await tx.$executeRawUnsafe(sql, ...args);
      if (changed !== 1) throw new SettingsConflict();
    });
  }
  rawCache.set(companyId, { raw, expiresAt: Date.now() + CACHE_TTL_MS });
}
