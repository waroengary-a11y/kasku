// npx tsx scripts/test-catalog.ts
import {
  DEFAULT_CHANNEL_SETTINGS, DEFAULT_SCHEMES, calculateCartNetRevenue,
  resolveChannelPrice,
} from "../src/lib/channel-settings";
import { catalogCostResolver } from "../src/lib/recipe-expansion";

function equal(label: string, actual: number, expected: number) {
  if (actual !== expected) throw new Error(`${label}: ${actual} != ${expected}`);
}

const channel = { ...DEFAULT_CHANNEL_SETTINGS.channels[1], commissionPct: 20, fixedFeePerOrder: 1000 };
const settings = {
  ...DEFAULT_CHANNEL_SETTINGS,
  productPrices: [{ productId: "fixed", channelId: channel.channelId, price: 0, fixedCommissionRp: 2000 }],
};
const normal = { productId: "normal", qty: 1, lineNet: 20000 };
const fixed = { productId: "fixed", qty: 1, lineNet: 20000 };
const cart = (items: typeof normal[], discount = 0, subsidy = 0, index = 0) =>
  calculateCartNetRevenue(items, discount, subsidy, channel, DEFAULT_SCHEMES[index], settings);

equal("fixed only", cart([fixed]).netRevenue, 18000);
equal("no order fee", cart([fixed]).fixedFee, 0);
equal("two portions", cart([{ ...fixed, qty: 2, lineNet: 40000 }]).netRevenue, 36000);
equal("normal", cart([normal]).netRevenue, 15000);
equal("mixed", cart([normal, fixed], 2000, 1000).netRevenue, 30400);
equal("commission before discount", cart([normal], 2000, 1000, 2).netRevenue, 13000);
equal("scheme without order fee", cart([normal], 0, 0, 1).fixedFee, 0);
const priced = { ...settings, upPrices: { n: { gofood: 20000, grabfood: 19000 } } };
equal("offline", resolveChannelPrice(15000, "n", "offline", priced).payPrice, 15000);
equal("online", resolveChannelPrice(15000, "n", "gofood", priced).payPrice, 20000);
equal("legacy promo", resolveChannelPrice(15000, "n", "gofood",
  { ...priced, strikePromos: { n: 12000 } }).payPrice, 12000);

const costs = catalogCostResolver(
  [{ id: "p", buyPrice: 20000 }, { id: "q", buyPrice: 30000 }, { id: "r", buyPrice: 8000 }],
  { base: [{ ingredientProductId: "p", qtyPerPortion: 2 }],
    menu: [{ ingredientProductId: "base", qtyPerPortion: 3 }] },
  { p: { conversionFactor: 10 }, q: { conversionFactor: 10 }, r: { conversionFactor: 4 } },
  { p: 2200 }, { p: 2100, q: 3100 },
);
equal("nested weighted cost", costs("menu"), 13200);
equal("latest purchase", costs("q"), 3100);
equal("master converted once", costs("r"), 2000);

// Contoh GoFood 1 Jan: Paket Komplit normal Rp42.000 + Telur Dadar
// Menu Murah Rp5.500 potongan tetap Rp500/item. Reguler = 20% x 42.000
// + Rp1.000/transaksi = Rp9.400; total potongan Rp9.900; bersih Rp37.600.
const gofoodSettings = {
  ...DEFAULT_CHANNEL_SETTINGS,
  productPrices: [{ productId: "telur", channelId: channel.channelId, price: 0, fixedCommissionRp: 500, menuMurah: true }],
};
const gofood = calculateCartNetRevenue(
  [{ productId: "paket", qty: 1, lineNet: 42000 }, { productId: "telur", qty: 1, lineNet: 5500 }],
  0, 0, channel, DEFAULT_SCHEMES[0], gofoodSettings);
equal("gofood gross", gofood.grossPrice, 47500);
equal("gofood reguler pct", gofood.pctCommissionAmount, 8400);
equal("gofood reguler fee", gofood.fixedFee, 1000);
equal("gofood menu murah", gofood.specialCommissionAmount, 500);
equal("gofood total cut", gofood.commissionAmount + gofood.fixedFee, 9900);
equal("gofood net", gofood.netRevenue, 37600);

console.log("KASKU catalog OK");
