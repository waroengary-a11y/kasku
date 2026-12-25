// Uji variasi menu tampil per channel: cukup level GRUP.
// channelVisibility lama per opsi diabaikan dan dibersihkan saat simpan.
// Jalankan: npx tsx scripts/test-variant-channel-visibility.ts
import assert from "node:assert";
import {
  DEFAULT_CHANNEL_SETTINGS,
  findHiddenVariantOptions,
  getProductVariantGroups,
  stripVariantOptionChannelVisibility,
  type ChannelSettingsPayload,
} from "../src/lib/channel-settings";
import { priceSelfOrderItems } from "../src/lib/self-order";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

function settings(): ChannelSettingsPayload {
  return {
    ...DEFAULT_CHANNEL_SETTINGS,
    variantGroups: [
      {
        id: "vg-sambal",
        name: "Pilih Sambal",
        selectionType: "single",
        required: true,
        options: [
          { id: "vo-pisah", name: "Sambal Pisah", extraPrice: 0 },
          { id: "vo-extra", name: "Extra Sambal", extraPrice: 2000, channelVisibility: { gofood: false } },
        ],
      },
      {
        id: "vg-tambahan",
        name: "Tambahan",
        selectionType: "multiple",
        required: false,
        channelVisibility: { shopeefood: false },
        options: [{ id: "vo-nasi", name: "Tambahan Nasi", extraPrice: 5000 }],
      },
    ],
    productVariants: { p1: ["vg-sambal", "vg-tambahan"] },
  };
}

check("default/data lama tanpa pengaturan: semua tampil semua channel", () => {
  const s = settings();
  delete s.variantGroups![0].options[1].channelVisibility;
  delete s.variantGroups![1].channelVisibility;
  for (const ch of ["offline", "gofood", "grabfood", "shopeefood"] as const) {
    const groups = getProductVariantGroups("p1", s, ch);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].options.length, 2);
  }
});

check("data lama opsi sembunyi di GoFood diabaikan: grup tampil, semua opsi tampil", () => {
  const s = settings();
  const go = getProductVariantGroups("p1", s, "gofood");
  assert.deepEqual(go[0].options.map((o) => o.id), ["vo-pisah", "vo-extra"]);
});

check("grup sembunyi di ShopeeFood: grup hilang, grup lain tetap", () => {
  const groups = getProductVariantGroups("p1", settings(), "shopeefood");
  assert.deepEqual(groups.map((g) => g.id), ["vg-sambal"]);
});

check("grup wajib sembunyi di channel: tidak tampil dan tidak mewajibkan", () => {
  const s = settings();
  s.variantGroups![0].channelVisibility = { grabfood: false };
  const groups = getProductVariantGroups("p1", s, "grabfood");
  assert.deepEqual(groups.map((g) => g.id), ["vg-tambahan"]);
  assert.equal(groups.filter((g) => g.required).length, 0);
});

check("keranjang lama: hanya grup sembunyi yang terdeteksi untuk penanda/blokir", () => {
  // vo-extra punya data lama sembunyi GoFood: diabaikan, tidak terdeteksi.
  assert.equal(findHiddenVariantOptions("p1", settings(), ["vo-extra", "vo-nasi"], "gofood").length, 0);
  const hiddenShopee = findHiddenVariantOptions("p1", settings(), ["vo-nasi"], "shopeefood");
  assert.deepEqual(hiddenShopee.map((h) => h.optionName), ["Tambahan Nasi"]);
});

check("self order mengikuti Offline: grup sembunyi Offline ditolak server", () => {
  const s = settings();
  s.variantGroups![0].channelVisibility = { offline: false };
  assert.throws(
    () =>
      priceSelfOrderItems(
        [{ id: "p1", name: "Ayam Geprek", sellPrice: 13000 }],
        s,
        [{ productId: "p1", qty: 1, variantOptionIds: ["vo-pisah", "vo-extra"] }]
      ),
    /tidak tampil untuk pesanan online/
  );
});

check("self order: grup wajib sembunyi Offline tidak mewajibkan pilihan", () => {
  const s = settings();
  s.variantGroups![0].channelVisibility = { offline: false };
  const priced = priceSelfOrderItems(
    [{ id: "p1", name: "Ayam Geprek", sellPrice: 13000 }],
    s,
    [{ productId: "p1", qty: 2, variantOptionIds: [] }]
  );
  assert.equal(priced.total, 26000);
});

check("server checkout menolak variasi grup sembunyi (helper yang sama)", () => {
  // Route checkout memakai findHiddenVariantOptions lalu balas 400;
  // di sini dibuktikan deteksinya per channel transaksi.
  const s = settings();
  assert.equal(findHiddenVariantOptions("p1", s, ["vo-nasi"], "shopeefood").length, 1);
  assert.equal(findHiddenVariantOptions("p1", s, ["vo-nasi"], "grabfood").length, 0);
  // Data lama per opsi tidak menolak checkout.
  assert.equal(findHiddenVariantOptions("p1", s, ["vo-extra"], "gofood").length, 0);
});

check("simpan membersihkan channelVisibility lama per opsi, grup tetap", () => {
  const cleaned = stripVariantOptionChannelVisibility(settings().variantGroups)!;
  assert.equal("channelVisibility" in cleaned[0].options[1], false);
  assert.deepEqual(cleaned[1].channelVisibility, { shopeefood: false });
  assert.equal(stripVariantOptionChannelVisibility(undefined), undefined);
});

console.log(`\n${passed} tes lolos`);
