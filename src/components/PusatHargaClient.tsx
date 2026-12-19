"use client";

import { useMemo, useState } from "react";
import { Search, Save, Tag, Info } from "lucide-react";
import { CurrencyInput } from "@/components/CurrencyInput";
import {
  CHANNEL_IDS,
  hasUpPrice,
  normalizeUpPriceEntry,
  ONLINE_CHANNEL_IDS,
  type ChannelId,
  type OnlineChannelId,
  type ProductUnitConversion,
  type RecipeIngredient,
  type UpPriceEntry,
  type UpPricePerChannel,
} from "@/lib/channel-settings";

const UP_CHANNEL_LABELS: Record<OnlineChannelId, string> = {
  gofood: "UP GoFood",
  grabfood: "UP GrabFood",
  shopeefood: "UP ShopeeFood",
};
type Draft = { dasar: string } & Record<OnlineChannelId, string>;
type ProductChannelVisibility = Record<string, Partial<Record<ChannelId, boolean>>>;

const VISIBILITY_CHANNEL_LABELS: Record<ChannelId, string> = {
  offline: "Offline",
  gofood: "GoFood",
  grabfood: "Grab",
  shopeefood: "Shopee",
};
const VISIBILITY_CHANNEL_TITLES: Record<ChannelId, string> = {
  offline: "Offline / Dine In (termasuk self order)",
  gofood: "GoFood",
  grabfood: "GrabFood",
  shopeefood: "ShopeeFood",
};

interface ProductItem {
  id: string;
  name: string;
  sku: string;
  unit: string;
  buyPrice: number;
  sellPrice: number;
  isPurchased: boolean;
  isSold: boolean;
  trackInventory: boolean;
  categoryId: string | null;
}

interface PusatHargaClientProps {
  initialProducts: ProductItem[];
  initialRecipes: Record<string, RecipeIngredient[]>;
  initialUnitConversions: Record<string, ProductUnitConversion>;
  initialUpPrices: Record<string, UpPriceEntry>;
  initialProductChannelVisibility?: ProductChannelVisibility;
  initialStrikePromos?: Record<string, number>;
  stockAvgCosts?: Record<string, number>;
  latestPurchaseCosts?: Record<string, number>;
}

function money(n: number) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);
}

/**
 * Pusat Harga — satu tempat mengatur Harga Dasar (offline) dan Harga UP
 * per channel online semua menu yang dijual. Offline coret otomatis dari
 * UP tertinggi; channel online harga fix. UP kosong = Harga Dasar.
 */
export function PusatHargaClient({
  initialProducts,
  initialRecipes,
  initialUnitConversions,
  initialUpPrices,
  initialProductChannelVisibility = {},
  initialStrikePromos = {},
  stockAvgCosts = {},
  latestPurchaseCosts = {},
}: PusatHargaClientProps) {
  const [products, setProducts] = useState<ProductItem[]>(initialProducts);
  const [upPrices, setUpPrices] = useState<Record<string, UpPriceEntry>>(initialUpPrices);
  const [strikePromos, setStrikePromos] = useState<Record<string, number>>(initialStrikePromos);
  const [showMigration, setShowMigration] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [migrationMsg, setMigrationMsg] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [visibility, setVisibility] = useState<ProductChannelVisibility>(initialProductChannelVisibility);
  const [visibilityDrafts, setVisibilityDrafts] = useState<Record<string, Record<ChannelId, boolean>>>({});
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState("");

  const recipes = initialRecipes;
  const unitConversions = initialUnitConversions;

  // Estimasi HPP dari resep (bertumpuk untuk sub-resep) — sama seperti
  // halaman Resep Menu, hanya untuk patokan saat menentukan harga.
  function hasSavedRecipe(id: string): boolean {
    return (recipes[id]?.length ?? 0) > 0;
  }
  function getRecipeHpp(menuId: string, seen: Set<string>): number {
    if (seen.has(menuId)) return 0;
    const recipe = recipes[menuId];
    if (!recipe || recipe.length === 0) return 0;
    const nextSeen = new Set(seen).add(menuId);
    return recipe.reduce(
      (s, r) => s + getIngredientUnitCost(r.ingredientProductId, nextSeen) * (Number(r.qtyPerPortion) || 0),
      0
    );
  }
  function getIngredientUnitCost(ingId: string, seen: Set<string> = new Set()): number {
    if (hasSavedRecipe(ingId)) return getRecipeHpp(ingId, seen);
    const ing = products.find((p) => p.id === ingId);
    if (!ing) return 0;
    const conv = unitConversions[ingId];
    if (conv && conv.conversionFactor > 0) return ing.buyPrice / conv.conversionFactor;
    const avg = stockAvgCosts[ingId] ?? 0;
    if (avg > 0) return avg;
    const latestPurchase = latestPurchaseCosts[ingId] ?? 0;
    if (latestPurchase > 0) return latestPurchase;
    return ing.buyPrice;
  }
  function menuHpp(menuId: string): number {
    return hasSavedRecipe(menuId) ? getRecipeHpp(menuId, new Set()) : 0;
  }

  const menus = useMemo(
    () =>
      products
        .filter((p) => p.isSold)
        .filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase())),
    [products, search]
  );

  function draftOf(p: ProductItem): Draft {
    if (drafts[p.id]) return drafts[p.id];
    const per = normalizeUpPriceEntry(upPrices[p.id]);
    return {
      dasar: String(p.sellPrice || ""),
      gofood: String(per.gofood || ""),
      grabfood: String(per.grabfood || ""),
      shopeefood: String(per.shopeefood || ""),
    };
  }
  // Visibilitas per channel: draft toggle menang; tersimpan hanya false
  // yang berarti sembunyi, kosong/true = tampil (kontrak sama dengan APK).
  function visibilityOf(p: ProductItem): Record<ChannelId, boolean> {
    if (visibilityDrafts[p.id]) return visibilityDrafts[p.id];
    const saved = visibility[p.id] ?? {};
    return {
      offline: saved.offline !== false,
      gofood: saved.gofood !== false,
      grabfood: saved.grabfood !== false,
      shopeefood: saved.shopeefood !== false,
    };
  }
  function toggleVisibility(p: ProductItem, ch: ChannelId) {
    const current = visibilityOf(p);
    setVisibilityDrafts((prev) => ({ ...prev, [p.id]: { ...current, [ch]: !current[ch] } }));
  }
  function isVisibilityDirty(p: ProductItem) {
    const draft = visibilityDrafts[p.id];
    if (!draft) return false;
    const saved = visibility[p.id] ?? {};
    return CHANNEL_IDS.some((ch) => draft[ch] !== (saved[ch] !== false));
  }
  function isDirty(p: ProductItem) {
    if (isVisibilityDirty(p)) return true;
    const d = drafts[p.id];
    if (!d) return false;
    const per = normalizeUpPriceEntry(upPrices[p.id]);
    return (
      Number(d.dasar || 0) !== p.sellPrice ||
      ONLINE_CHANNEL_IDS.some((ch) => Number(d[ch] || 0) !== (per[ch] ?? 0))
    );
  }
  const dirtyMenus = products.filter((p) => p.isSold && isDirty(p));

  // Migrasi harga coret lama (strikePromos) ke Pusat Harga:
  // Harga Dasar := harga coret (yang dibayar pelanggan), Harga UP :=
  // harga normal lama, lalu entri coret dihapus. Menu yang sudah punya
  // UP atau harga normalnya tidak lebih besar dari coret dilewati.
  const migrationPlan = useMemo(() => {
    const eligible: { product: ProductItem; coret: number }[] = [];
    const skipped: { name: string; reason: string }[] = [];
    for (const [productId, coretRaw] of Object.entries(strikePromos)) {
      const coret = Number(coretRaw) || 0;
      if (coret <= 0) continue;
      const product = products.find((p) => p.id === productId);
      if (!product || !product.isSold) {
        skipped.push({ name: product?.name ?? productId, reason: "bukan menu yang dijual" });
      } else if (hasUpPrice(upPrices[productId])) {
        skipped.push({ name: product.name, reason: "sudah punya Harga UP" });
      } else if (product.sellPrice <= coret) {
        skipped.push({ name: product.name, reason: "harga normal tidak lebih besar dari harga coret" });
      } else {
        eligible.push({ product, coret });
      }
    }
    return { eligible, skipped };
  }, [products, strikePromos, upPrices]);

  async function migrateStrikePromos() {
    if (migrating || migrationPlan.eligible.length === 0) return;
    setMigrating(true);
    setError("");
    setMigrationMsg(null);
    const succeeded: { product: ProductItem; coret: number }[] = [];
    const failed: string[] = [];
    try {
      // 1) Harga Dasar per menu dulu; coret menu yang gagal tidak disentuh.
      for (const item of migrationPlan.eligible) {
        try {
          const res = await fetch(`/api/products/${item.product.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sellPrice: item.coret }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || "gagal menyimpan Harga Dasar");
          }
          succeeded.push(item);
        } catch (e) {
          failed.push(`${item.product.name} (${e instanceof Error ? e.message : "gagal"})`);
        }
      }
      if (succeeded.length === 0) {
        throw new Error(`Migrasi gagal semua: ${failed.join(", ")}`);
      }
      // 2) Harga UP = harga normal lama.
      const nextUpPrices: Record<string, UpPriceEntry> = { ...upPrices };
      for (const item of succeeded) {
        nextUpPrices[item.product.id] = {
          gofood: item.product.sellPrice,
          grabfood: item.product.sellPrice,
          shopeefood: item.product.sellPrice,
        };
      }
      let res = await fetch("/api/channel-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ upPrices: nextUpPrices }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          (data.error || "Gagal menyimpan Harga UP.") +
            " Harga Dasar sudah berubah; harga coret belum dikosongkan, coba migrasi lagi."
        );
      }
      // 3) Baru kosongkan harga coret menu yang berhasil (kirim map lengkap).
      const nextStrikePromos = { ...strikePromos };
      for (const item of succeeded) delete nextStrikePromos[item.product.id];
      res = await fetch("/api/channel-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ strikePromos: nextStrikePromos }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          (data.error || "Gagal mengosongkan harga coret.") +
            " Dasar/UP sudah tersimpan; kosongkan harga coret manual di Diskon & Promo."
        );
      }
      setProducts((prev) =>
        prev.map((p) => {
          const hit = succeeded.find((x) => x.product.id === p.id);
          return hit ? { ...p, sellPrice: hit.coret } : p;
        })
      );
      setUpPrices(nextUpPrices);
      setStrikePromos(nextStrikePromos);
      setDrafts({});
      setShowMigration(false);
      const skippedText = migrationPlan.skipped.length
        ? ` Dilewati: ${migrationPlan.skipped.map((x) => `${x.name} (${x.reason})`).join(", ")}.`
        : "";
      const failedText = failed.length ? ` Gagal: ${failed.join(", ")}.` : "";
      setMigrationMsg(
        `Migrasi selesai: ${succeeded.length} menu dipindah dari harga coret ke Pusat Harga.${skippedText}${failedText}`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Migrasi harga coret gagal.");
    } finally {
      setMigrating(false);
    }
  }


  async function saveAll() {
    if (dirtyMenus.length === 0 || saving) return;
    setSaving(true);
    setError("");
    setSavedMsg(null);
    try {
      const nextUpPrices: Record<string, UpPriceEntry> = { ...upPrices };
      const nextVisibility: ProductChannelVisibility = { ...visibility };
      const nextProducts = [...products];
      for (const p of dirtyMenus) {
        const d = draftOf(p);
        const dasar = Number(d.dasar || 0);
        if (dasar !== p.sellPrice) {
          const res = await fetch(`/api/products/${p.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sellPrice: dasar }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || `Gagal menyimpan Harga Dasar ${p.name}.`);
          }
          const idx = nextProducts.findIndex((x) => x.id === p.id);
          if (idx >= 0) nextProducts[idx] = { ...nextProducts[idx], sellPrice: dasar };
        }
        const per: UpPricePerChannel = {};
        for (const ch of ONLINE_CHANNEL_IDS) {
          const v = Number(d[ch] || 0);
          if (v > 0) per[ch] = v;
        }
        if (Object.keys(per).length > 0) nextUpPrices[p.id] = per;
        else delete nextUpPrices[p.id];
        // Simpan hanya channel yang disembunyikan (false); semua tampil
        // = entri produk dihapus (bawaan tampil di semua channel).
        const vis = visibilityOf(p);
        const hidden: Partial<Record<ChannelId, boolean>> = {};
        for (const ch of CHANNEL_IDS) {
          if (!vis[ch]) hidden[ch] = false;
        }
        if (Object.keys(hidden).length > 0) nextVisibility[p.id] = hidden;
        else delete nextVisibility[p.id];
      }
      const res = await fetch("/api/channel-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ upPrices: nextUpPrices, productChannelVisibility: nextVisibility }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Gagal menyimpan Harga UP / visibilitas menu.");
      }
      setProducts(nextProducts);
      setUpPrices(nextUpPrices);
      setVisibility(nextVisibility);
      setDrafts({});
      setVisibilityDrafts({});
      setSavedMsg(`Perubahan ${dirtyMenus.length} menu tersimpan.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan harga.");
    } finally {
      setSaving(false);
    }
  }

  function renderVisibilityToggles(p: ProductItem) {
    const vis = visibilityOf(p);
    return (
      <div className="flex flex-wrap gap-1" role="group" aria-label={`Tampil di channel untuk ${p.name}`}>
        {CHANNEL_IDS.map((ch) => (
          <button
            key={ch}
            type="button"
            onClick={() => toggleVisibility(p, ch)}
            aria-pressed={vis[ch]}
            title={`${VISIBILITY_CHANNEL_TITLES[ch]}: ${vis[ch] ? "tampil — klik untuk sembunyikan" : "sembunyi — klik untuk tampilkan"}`}
            className={`px-2 py-1 rounded-md border text-[11px] font-bold transition ${
              vis[ch]
                ? "bg-emerald-100 text-emerald-800 border-emerald-300 hover:bg-emerald-200"
                : "bg-white text-slate-300 border-slate-200 line-through hover:text-slate-500"
            }`}
          >
            {VISIBILITY_CHANNEL_LABELS[ch]}
          </button>
        ))}
      </div>
    );
  }

  function renderPriceInput(p: ProductItem, field: "dasar" | OnlineChannelId, label?: string) {
    const d = draftOf(p);
    const input = (
      <CurrencyInput
        value={d[field]}
        onValueChange={(v) => setDrafts((prev) => ({ ...prev, [p.id]: { ...draftOf(p), [field]: v } }))}
        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm font-bold text-right bg-white"
        placeholder={field === "dasar" ? "0" : "Kosong = Dasar"}
      />
    );
    if (!label) return input;
    return (
      <label className="block">
        <span className="block text-[11px] font-semibold text-slate-500 uppercase mb-1">{label}</span>
        {input}
      </label>
    );
  }

  return (
    <div className="space-y-4 pb-24">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Tag className="w-5 h-5 text-blue-600" /> Pusat Harga
          </h1>
          <p className="text-sm text-slate-500 mt-0.5 max-w-2xl">
            Atur <b>Harga Dasar</b> dan <b>Harga UP per channel</b> semua menu yang dijual dari satu tempat.
            Offline tampil UP tertinggi dengan coret/diskon otomatis ke Harga Dasar; GoFood/GrabFood/ShopeeFood
            harga fix sesuai UP masing-masing (UP kosong = ikut Harga Dasar).
            Kolom <b>Tampil di</b> mengatur menu tampil/sembunyi per channel di kasir
            (Offline juga berlaku untuk self order); klik toggle lalu Simpan Semua.
          </p>
        </div>
        <button
          type="button"
          onClick={saveAll}
          disabled={saving || dirtyMenus.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-40"
        >
          <Save className="w-4 h-4" />
          {saving ? "Menyimpan..." : dirtyMenus.length > 0 ? `Simpan Semua (${dirtyMenus.length})` : "Simpan Semua"}
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700">{error}</div>
      )}
      {savedMsg && !error && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-700">{savedMsg}</div>
      )}


      {migrationMsg && !error && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-700">{migrationMsg}</div>
      )}

      {migrationPlan.eligible.length > 0 && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-amber-900">
              <b>{migrationPlan.eligible.length} menu</b> masih memakai harga coret lama. Selama coret aktif,
              Harga UP menu itu tidak kepakai. Pindahkan ke Pusat Harga: Harga Dasar jadi harga coret,
              Harga UP jadi harga normal lama.
            </p>
            <button
              type="button"
              onClick={() => setShowMigration((v) => !v)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 text-white text-sm font-bold hover:bg-amber-700"
            >
              Migrasi harga coret ke Pusat Harga ({migrationPlan.eligible.length} menu)
            </button>
          </div>
          {showMigration && (
            <div className="space-y-3">
              <div className="bg-white rounded-lg border border-amber-200 overflow-hidden overflow-x-auto">
                <table className="w-full text-sm min-w-[560px]">
                  <thead className="bg-amber-100/60 text-left text-xs font-semibold text-amber-900 uppercase">
                    <tr>
                      <th className="px-3 py-2">Menu</th>
                      <th className="px-3 py-2 text-right">Harga Dasar</th>
                      <th className="px-3 py-2 text-right">UP Go/Grab/Shopee baru</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100">
                    {migrationPlan.eligible.map(({ product, coret }) => (
                      <tr key={product.id}>
                        <td className="px-3 py-2 font-semibold text-slate-900">{product.name}</td>
                        <td className="px-3 py-2 text-right text-slate-600">
                          {money(product.sellPrice)} → <b className="text-slate-900">{money(coret)}</b>
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-900">{money(product.sellPrice)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {migrationPlan.skipped.length > 0 && (
                <p className="text-xs text-amber-800">
                  Dilewati: {migrationPlan.skipped.map((x) => `${x.name} (${x.reason})`).join(", ")}.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={migrateStrikePromos}
                  disabled={migrating}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 text-white text-sm font-bold hover:bg-amber-700 disabled:opacity-50"
                >
                  {migrating ? "Memigrasi..." : `Ya, migrasi ${migrationPlan.eligible.length} menu sekarang`}
                </button>
                <button
                  type="button"
                  onClick={() => setShowMigration(false)}
                  disabled={migrating}
                  className="px-4 py-2.5 rounded-xl border border-amber-300 text-amber-900 text-sm font-semibold hover:bg-amber-100 disabled:opacity-50"
                >
                  Batal
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="relative max-w-sm">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari menu..."
          className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
        />
      </div>

      {/* Mobile: kartu per menu (input & toggle yang sama, draft bersama) */}
      <div className="space-y-3 md:hidden">
        {menus.map((p) => {
          const d = draftOf(p);
          const dasar = Number(d.dasar || 0);
          const hpp = menuHpp(p.id);
          const dirty = isDirty(p);
          return (
            <div
              key={p.id}
              className={`rounded-xl border p-3 space-y-3 ${dirty ? "bg-amber-50/60 border-amber-300" : "bg-white border-slate-200"}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">{p.name}</div>
                  <div className="text-xs text-slate-400 font-mono">{p.sku}</div>
                </div>
                <div className="text-right text-xs text-slate-500">
                  <div>HPP {hpp > 0 ? money(Math.round(hpp)) : "—"}</div>
                  <div className={`font-semibold ${dasar - hpp >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                    Laba {hpp > 0 ? money(Math.round(dasar - hpp)) : "—"}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {renderPriceInput(p, "dasar", "Harga Dasar (Offline)")}
                {ONLINE_CHANNEL_IDS.map((ch) => (
                  <div key={ch}>{renderPriceInput(p, ch, UP_CHANNEL_LABELS[ch])}</div>
                ))}
              </div>
              <div>
                <span className="block text-[11px] font-semibold text-slate-500 uppercase mb-1">Tampil di</span>
                {renderVisibilityToggles(p)}
              </div>
            </div>
          );
        })}
        {menus.length === 0 && (
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-400">
            Belum ada menu yang dijual.
          </div>
        )}
      </div>

      <div className="hidden md:block bg-white rounded-xl border border-slate-200 overflow-hidden overflow-x-auto">
        <table className="w-full text-sm min-w-[1180px]">
          <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-3">Menu</th>
              <th className="px-4 py-3 text-right">HPP</th>
              <th className="px-4 py-3 text-right w-40">Harga Dasar (Offline)</th>
              {ONLINE_CHANNEL_IDS.map((ch) => (
                <th key={ch} className="px-4 py-3 text-right w-40">{UP_CHANNEL_LABELS[ch]}</th>
              ))}
              <th className="px-4 py-3 w-52">Tampil di</th>
              <th className="px-4 py-3 text-right">Laba Offline</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {menus.map((p) => {
              const d = draftOf(p);
              const dasar = Number(d.dasar || 0);
              const hpp = menuHpp(p.id);
              const dirty = isDirty(p);
              return (
                <tr key={p.id} className={dirty ? "bg-amber-50/60" : "hover:bg-slate-50"}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{p.name}</div>
                    <div className="text-xs text-slate-400 font-mono">{p.sku}</div>
                  </td>
                  <td className="px-4 py-3 text-right text-slate-600">
                    {hpp > 0 ? money(Math.round(hpp)) : <span className="text-slate-300">—</span>}
                  </td>
                  <td className="px-4 py-3">{renderPriceInput(p, "dasar")}</td>
                  {ONLINE_CHANNEL_IDS.map((ch) => (
                    <td key={ch} className="px-4 py-3">{renderPriceInput(p, ch)}</td>
                  ))}
                  <td className="px-4 py-3">{renderVisibilityToggles(p)}</td>
                  <td className={`px-4 py-3 text-right font-semibold ${dasar - hpp >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                    {hpp > 0 ? money(Math.round(dasar - hpp)) : <span className="text-slate-300">—</span>}
                  </td>
                </tr>
              );
            })}
            {menus.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-400">
                  Belum ada menu yang dijual.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-start gap-2 text-xs text-slate-500">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <p>
          Baris berwarna kuning berarti belum disimpan. UP satu channel dikosongkan = channel itu memakai
          Harga Dasar. Toggle Tampil di yang dicoret berarti menu disembunyikan di channel itu (kasir channel
          tersebut, dan self order untuk Offline); menu tetap ada di Produk/Pusat Harga. Estimasi HPP
          mengikuti resep menu (termasuk resep dasar).
        </p>
      </div>

      {dirtyMenus.length > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-900 text-white shadow-2xl">
          <span className="text-sm font-semibold">{dirtyMenus.length} menu berubah</span>
          <button
            type="button"
            onClick={saveAll}
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 text-sm font-bold hover:bg-blue-500 disabled:opacity-50"
          >
            <Save className="w-4 h-4" /> {saving ? "Menyimpan..." : "Simpan Semua"}
          </button>
        </div>
      )}
    </div>
  );
}
