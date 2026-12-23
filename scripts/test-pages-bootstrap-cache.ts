// Uji logika cache bootstrap Pages (src/lib/pages-bootstrap-cache.ts).
// Jalankan: npx tsx scripts/test-pages-bootstrap-cache.ts
import assert from "node:assert";
import {
  __resetBootstrapCacheForTest,
  __setBootstrapCacheStorageForTest,
  bootstrapCacheKey,
  bootstrapFailureBackoffActive,
  clearBootstrapCache,
  dedupeBootstrapFetch,
  getAnyBootstrapBase,
  getBootstrapCache,
  isBootstrapCacheFresh,
  markBootstrapCacheDirty,
  noteBootstrapFailure,
  setBootstrapCache,
  BOOTSTRAP_HARD_TTL_MS,
  BOOTSTRAP_SOFT_TTL_MS,
  type CacheStorage,
} from "../src/lib/pages-bootstrap-cache";

let passed = 0;
function check(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve(fn()).then(() => {
    passed++;
    console.log(`ok - ${name}`);
  });
}

function fakeStorage(): CacheStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
    keys: () => [...map.keys()],
  };
}

const dataA = { user: { userId: "u1" }, company: { id: "c1" }, invoices: [1] };
const dataB = { user: { userId: "u2" }, company: { id: "c1" }, invoices: [2] };

async function main() {
  const store = fakeStorage();
  __setBootstrapCacheStorageForTest(store);
  __resetBootstrapCacheForTest();
  const t0 = 1_000_000;

  await check("kunjungan kedua render dari cache sebelum fetch", () => {
    setBootstrapCache(bootstrapCacheKey("penjualan"), dataA, t0);
    const cached = getBootstrapCache(bootstrapCacheKey("penjualan"), t0 + 1000);
    assert.equal(cached?.data, dataA);
    assert.equal(isBootstrapCacheFresh(cached, t0 + 1000), true);
  });

  await check("bolak-balik menu dalam TTL lunak = segar, 0 fetch tambahan", () => {
    const cached = getBootstrapCache(bootstrapCacheKey("penjualan"), t0 + BOOTSTRAP_SOFT_TTL_MS - 1);
    assert.equal(isBootstrapCacheFresh(cached, t0 + BOOTSTRAP_SOFT_TTL_MS - 1), true);
    assert.equal(isBootstrapCacheFresh(cached, t0 + BOOTSTRAP_SOFT_TTL_MS + 1), false);
  });

  await check("cache bertahan di sessionStorage sesudah memori kosong", () => {
    __resetBootstrapCacheForTest();
    const cached = getBootstrapCache(bootstrapCacheKey("penjualan"), t0 + 2000);
    assert.deepEqual((cached?.data as typeof dataA).invoices, [1]);
  });

  await check("TTL keras membuang cache", () => {
    assert.equal(getBootstrapCache(bootstrapCacheKey("penjualan"), t0 + BOOTSTRAP_HARD_TTL_MS + 1), null);
    assert.equal(store.map.size, 0);
  });

  await check("mutasi menandai kotor: tetap tampil tapi wajib refresh", () => {
    setBootstrapCache(bootstrapCacheKey("penjualan"), dataA, t0);
    markBootstrapCacheDirty();
    const cached = getBootstrapCache(bootstrapCacheKey("penjualan"), t0 + 1000);
    assert.ok(cached);
    assert.equal(isBootstrapCacheFresh(cached, t0 + 1000), false);
  });

  await check("logout/401 clear membuang memori + storage", () => {
    clearBootstrapCache();
    assert.equal(getBootstrapCache(bootstrapCacheKey("penjualan"), t0 + 1000), null);
    assert.equal(store.map.size, 0);
  });

  await check("identitas akun lain membuang cache lama", () => {
    setBootstrapCache(bootstrapCacheKey("penjualan"), dataA, t0);
    setBootstrapCache(bootstrapCacheKey("pembelian"), dataB, t0);
    assert.equal(getBootstrapCache(bootstrapCacheKey("penjualan"), t0 + 1000), null);
    assert.ok(getBootstrapCache(bootstrapCacheKey("pembelian"), t0 + 1000));
  });

  await check("base shell dari entri mana pun", () => {
    assert.equal((getAnyBootstrapBase<typeof dataB>(t0 + 1000))?.user.userId, "u2");
  });

  await check("dedupe fetch bersamaan screen sama = 1 panggilan", async () => {
    let calls = 0;
    const fetcher = async () => { calls++; await new Promise((r) => setTimeout(r, 10)); return calls; };
    const [a, b] = await Promise.all([
      dedupeBootstrapFetch("penjualan:", fetcher),
      dedupeBootstrapFetch("penjualan:", fetcher),
    ]);
    assert.equal(calls, 1);
    assert.equal(a, b);
  });

  await check("backoff kegagalan aktif lalu lewat", () => {
    noteBootstrapFailure(30_000, t0);
    assert.equal(bootstrapFailureBackoffActive(t0 + 1000), true);
    assert.equal(bootstrapFailureBackoffActive(t0 + 31_000), false);
  });

  console.log(`\n${passed} tes lolos`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
