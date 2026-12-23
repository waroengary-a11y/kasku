// Cache bootstrap halaman statis Pages (cache-first seperti APK):
// buka menu yang pernah dibuka render dari cache SEGERA tanpa
// skeleton, refresh latar satu kali bila cache sudah lewat TTL lunak.
// Tujuan: terasa instan seperti Worker SSR tanpa boros D1/Workers —
// bolak-balik menu dalam TTL lunak = 0 fetch tambahan, tanpa polling,
// tanpa prefetch semua menu.
//
// Keamanan: cache hanya di sessionStorage (hidup selama tab, hilang
// saat tab ditutup) + memori. Kunci screen+id, isi membawa userId +
// companyId; identitas berbeda dari data baru -> semua cache dibuang.
// Logout, login, dan bootstrap 401/403 membuang seluruh cache.
// Mutasi /api sukses (POST/PUT/PATCH/DELETE) menandai semua entri
// kotor: kunjungan berikutnya tetap render cache + penanda
// "Memperbarui…" sambil fetch latar, lalu data ditukar.

export const BOOTSTRAP_SOFT_TTL_MS = 45_000;
export const BOOTSTRAP_HARD_TTL_MS = 30 * 60_000;
const STORAGE_PREFIX = "kasku:pages-bootstrap:v1:";

export interface BootstrapCacheEntry<T = unknown> {
  data: T;
  fetchedAt: number;
  dirty?: boolean;
}

export interface CacheStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
}

function browserStorage(): CacheStorage | null {
  try {
    if (typeof window === "undefined") return null;
    const store = window.sessionStorage;
    return {
      getItem: (k) => store.getItem(k),
      setItem: (k, v) => store.setItem(k, v),
      removeItem: (k) => store.removeItem(k),
      keys: () => Object.keys(store),
    };
  } catch {
    return null;
  }
}

let storageOverride: CacheStorage | null | undefined;
export function __setBootstrapCacheStorageForTest(storage: CacheStorage | null) {
  storageOverride = storage;
}
function storage(): CacheStorage | null {
  return storageOverride !== undefined ? storageOverride : browserStorage();
}

const memory = new Map<string, BootstrapCacheEntry>();
const inFlight = new Map<string, Promise<unknown>>();
let identity: string | null = null;
let failureUntil = 0;

export function bootstrapCacheKey(screen: string, id?: string): string {
  return `${screen}:${id ?? ""}`;
}

function identityOf(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { user?: { userId?: unknown }; company?: { id?: unknown } };
  if (typeof d.user?.userId === "string" && typeof d.company?.id === "string") {
    return `${d.user.userId}:${d.company.id}`;
  }
  return null;
}

function readStorage(key: string): BootstrapCacheEntry | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BootstrapCacheEntry;
    if (!parsed || typeof parsed.fetchedAt !== "number" || !("data" in parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Entri cache yang masih boleh dirender (di bawah TTL keras). */
export function getBootstrapCache<T>(key: string, now = Date.now()): BootstrapCacheEntry<T> | null {
  let entry = memory.get(key) as BootstrapCacheEntry<T> | undefined;
  if (!entry) {
    const stored = readStorage(key);
    if (stored) {
      entry = stored as BootstrapCacheEntry<T>;
      memory.set(key, entry);
      const id = identityOf(entry.data);
      if (id && !identity) identity = id;
    }
  }
  if (!entry) return null;
  if (now - entry.fetchedAt > BOOTSTRAP_HARD_TTL_MS) {
    memory.delete(key);
    try { storage()?.removeItem(STORAGE_PREFIX + key); } catch { /* abaikan */ }
    return null;
  }
  return entry;
}

/** Segar = tidak perlu fetch latar sama sekali. */
export function isBootstrapCacheFresh(entry: BootstrapCacheEntry | null, now = Date.now()): boolean {
  return !!entry && !entry.dirty && now - entry.fetchedAt < BOOTSTRAP_SOFT_TTL_MS;
}

export function setBootstrapCache(key: string, data: unknown, now = Date.now()): void {
  const id = identityOf(data);
  if (id) {
    if (identity && identity !== id) clearBootstrapCache();
    identity = id;
  }
  const entry: BootstrapCacheEntry = { data, fetchedAt: now };
  memory.set(key, entry);
  try {
    storage()?.setItem(STORAGE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // sessionStorage penuh/ditolak: cache memori tetap jalan.
  }
}

export function clearBootstrapCache(): void {
  memory.clear();
  identity = null;
  const store = storage();
  if (!store) return;
  try {
    for (const key of store.keys()) {
      if (key.startsWith(STORAGE_PREFIX)) store.removeItem(key);
    }
  } catch { /* abaikan */ }
}

/** Sesudah mutasi sukses: data lama boleh tampil sesaat dengan
 *  penanda, tapi wajib refresh latar pada kunjungan berikutnya. */
export function markBootstrapCacheDirty(): void {
  for (const [key, entry] of memory) {
    entry.dirty = true;
    try { storage()?.setItem(STORAGE_PREFIX + key, JSON.stringify(entry)); } catch { /* abaikan */ }
  }
  const store = storage();
  if (!store) return;
  try {
    for (const key of store.keys()) {
      if (!key.startsWith(STORAGE_PREFIX)) continue;
      const short = key.slice(STORAGE_PREFIX.length);
      if (memory.has(short)) continue;
      const entry = readStorage(short);
      if (entry) {
        entry.dirty = true;
        store.setItem(key, JSON.stringify(entry));
      }
    }
  } catch { /* abaikan */ }
}

/** Base (user/company/shell) dari entri mana pun yang masih hidup,
 *  agar sidebar tidak hilang saat menu pertama kali dimuat. */
export function getAnyBootstrapBase<T>(now = Date.now()): T | null {
  for (const key of [...memory.keys()]) {
    const entry = getBootstrapCache<T>(key, now);
    if (entry && identityOf(entry.data)) return entry.data;
  }
  const store = storage();
  if (store) {
    try {
      for (const key of store.keys()) {
        if (!key.startsWith(STORAGE_PREFIX)) continue;
        const entry = getBootstrapCache<T>(key.slice(STORAGE_PREFIX.length), now);
        if (entry && identityOf(entry.data)) return entry.data;
      }
    } catch { /* abaikan */ }
  }
  return null;
}

/** Dedupe fetch bersamaan untuk screen yang sama. */
export function dedupeBootstrapFetch<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = fetcher().finally(() => {
    if (inFlight.get(key) === promise) inFlight.delete(key);
  });
  inFlight.set(key, promise as Promise<unknown>);
  return promise;
}

/** Backoff sesudah 429/503/gagal: jangan tembak ulang beruntun. */
export function noteBootstrapFailure(retryAfterMs = 30_000, now = Date.now()): void {
  failureUntil = Math.max(failureUntil, now + Math.max(3_000, retryAfterMs));
}
export function bootstrapFailureBackoffActive(now = Date.now()): boolean {
  return now < failureUntil;
}
export function __resetBootstrapCacheForTest(): void {
  memory.clear();
  inFlight.clear();
  identity = null;
  failureUntil = 0;
}

let fetchWrapped = false;
/**
 * Pasang sekali di client Pages: mutasi /api sukses menandai cache
 * kotor; login/logout membuang cache. GET tidak disentuh.
 */
export function installBootstrapCacheInvalidation(): void {
  if (fetchWrapped || typeof window === "undefined") return;
  fetchWrapped = true;
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await originalFetch(input, init);
    try {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      const path = new URL(url, window.location.origin).pathname;
      if (path.startsWith("/api/") && method !== "GET" && response.ok) {
        if (path === "/api/auth/session" || path === "/api/auth/login") {
          clearBootstrapCache();
        } else {
          markBootstrapCacheDirty();
        }
      }
    } catch { /* invalidasi tidak boleh menggagalkan request */ }
    return response;
  };
}
