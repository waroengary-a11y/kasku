import { prisma } from "@/lib/prisma";
import { ChannelSettingsPayload, DEFAULT_CHANNEL_SETTINGS } from "./channel-settings";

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

  if (!raw.startsWith(KEY_PREFIX)) return DEFAULT_CHANNEL_SETTINGS;

  try {
    const parsed = JSON.parse(raw.slice(KEY_PREFIX.length));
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
