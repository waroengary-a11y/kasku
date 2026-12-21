// Proxy API same-origin untuk Cloudflare Pages (ayamary.pages.dev).
//
// User belum punya domain sendiri, jadi Worker route <host>/api/*
// mustahil dipasang. Pages Function ini menangkap semua /api/* di
// origin Pages dan meneruskannya ke Worker `kasku` yang sama persis
// (kontrak API APK tidak berubah). Cookie sesi tetap same-origin:
// Set-Cookie dari Worker diteruskan apa adanya (cookie tanpa atribut
// Domain, path=/), jadi login di ayamary.pages.dev bekerja tanpa CORS.
//
// Kuota jujur: request ke Function ini DIHITUNG kuota Workers
// (dokumentasi Pages pricing), sama seperti request API sebelumnya.
// Yang gratis tanpa batas hanya halaman/aset statis yang tidak
// memanggil Function. Itu memang tujuan migrasi: halaman tidak lagi
// membakar kuota, API saja yang dihitung.
//
// Jalur downstream, urutan prioritas:
// 1. Service binding `API` -> Worker `kasku` bila dipasang di
//    dashboard Pages (Settings -> Bindings -> Add -> Service binding,
//    variable name API, service kasku). Lebih hemat: panggilan
//    service binding dihitung satu request, tanpa lewat internet.
//    Binding TIDAK dideklarasikan di wrangler.jsonc root karena file
//    itu milik Worker live (name kasku, main OpenNext); menjadikannya
//    konfigurasi Pages (pages_build_output_dir) akan menimpa
//    konfigurasi dashboard Pages ayamary/kasku-pages. Jadi binding
//    hanya lewat dashboard, dan kode ini jalan tanpanya.
// 2. fetch ke https://kasku.waroengary.workers.dev (default, tanpa
//    pengaturan dashboard apa pun). Ini dihitung dua request Workers
//    per panggilan API (Function + Worker tujuan).

interface ServiceBinding {
  fetch: (request: Request) => Promise<Response>;
}

interface Env {
  API?: ServiceBinding;
  // Opsional: override origin Worker tujuan (mis. untuk preview).
  API_ORIGIN?: string;
}

interface PagesContext {
  request: Request;
  env: Env;
  waitUntil: (promise: Promise<unknown>) => void;
}

// GET publik yang boleh di-cache di edge (caches.default) sesuai
// Cache-Control dari Worker: menu self order, foto produk publik,
// gambar QRIS. Hit cache menghemat panggilan ke Worker API/D1/R2.
// Endpoint lain (termasuk semua yang ber-sesi) tidak pernah di-cache.
const EDGE_CACHEABLE_PATHS = [
  /^\/api\/self-order\/menu$/,
  /^\/api\/self-order\/image\/[^/]+$/,
  /^\/api\/self-order\/qris-image$/,
];

function isEdgeCacheable(request: Request, pathname: string): boolean {
  if (request.method.toUpperCase() !== "GET") return false;
  // Permintaan cache-bust eksplisit (mis. pratinjau QRIS sesudah
  // upload: ?t= + no-store) wajib sampai ke Worker.
  const cacheControl = request.headers.get("cache-control") || "";
  if (/no-store|no-cache/i.test(cacheControl)) return false;
  return EDGE_CACHEABLE_PATHS.some((pattern) => pattern.test(pathname));
}

const DEFAULT_API_ORIGIN = "https://kasku.waroengary.workers.dev";

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const incoming = new URL(request.url);

  const edgeCacheable = isEdgeCacheable(request, incoming.pathname);
  // Kunci cache = URL publik apa adanya (query ikut: ?v=imageKey foto
  // dan ?t= QRIS membedakan isi). Cookie tidak ikut kunci: respons
  // endpoint ini publik dan sama untuk semua pengunjung.
  const cacheKey = edgeCacheable ? new Request(incoming.toString()) : null;
  if (cacheKey) {
    const cached = await (caches as unknown as { default: Cache }).default.match(cacheKey);
    if (cached) return cached;
  }
  const apiOrigin = (env.API_ORIGIN || DEFAULT_API_ORIGIN).replace(/\/$/, "");
  const target = new URL(incoming.pathname + incoming.search, apiOrigin);

  const headers = new Headers(request.headers);
  headers.delete("host");
  // Origin publik pemanggil (ayamary.pages.dev) diteruskan supaya
  // Worker bisa membuat link tracking same-origin dan cookie Secure
  // (auth.ts membaca x-forwarded-proto). IP asli untuk rate limit
  // login/self-order: cf-connecting-ip di request masuk adalah IP
  // pengunjung; tanpa ini Worker hanya melihat IP Function.
  headers.set("x-forwarded-host", incoming.host);
  headers.set("x-forwarded-proto", incoming.protocol.replace(":", ""));
  const clientIp = request.headers.get("cf-connecting-ip");
  if (clientIp && !headers.get("x-forwarded-for")) {
    headers.set("x-forwarded-for", clientIp);
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  // Body dibuffer (JSON/form/upload foto produk) supaya bisa diteruskan
  // apa adanya ke service binding maupun fetch tanpa duplex stream.
  const body = hasBody ? await request.arrayBuffer() : undefined;
  if (body !== undefined) {
    headers.set("content-length", String(body.byteLength));
  } else {
    headers.delete("content-length");
  }

  const proxyRequest = new Request(target.toString(), {
    method,
    headers,
    body: body !== undefined && body.byteLength > 0 ? body : undefined,
    redirect: "manual",
  });

  const response = env.API
    ? await env.API.fetch(proxyRequest)
    : await fetch(proxyRequest);

  if (cacheKey && response.ok && !response.headers.get("set-cookie")) {
    const cacheControl = response.headers.get("cache-control") || "";
    // Hormati Cache-Control Worker: hanya simpan yang dinyatakan
    // public dan bukan no-store/no-cache/private.
    if (
      /\bpublic\b/i.test(cacheControl) &&
      !/no-store|no-cache|private/i.test(cacheControl)
    ) {
      context.waitUntil(
        (caches as unknown as { default: Cache }).default.put(cacheKey, response.clone()).catch(() => undefined)
      );
    }
  }

  // Redirect dari Worker yang menunjuk origin workers.dev ditulis ulang
  // ke origin Pages supaya browser tidak pindah domain (cookie sesi
  // menempel di ayamary.pages.dev). Header lain, termasuk Set-Cookie,
  // diteruskan apa adanya.
  const location = response.headers.get("location");
  if (location && location.startsWith(apiOrigin)) {
    const responseHeaders = new Headers(response.headers);
    responseHeaders.set(
      "location",
      incoming.origin + location.slice(apiOrigin.length)
    );
    // Headers biasa bisa menggabungkan Set-Cookie; salin satu-satu.
    const setCookies =
      typeof response.headers.getSetCookie === "function"
        ? response.headers.getSetCookie()
        : [];
    if (setCookies.length > 0) {
      responseHeaders.delete("set-cookie");
      for (const cookie of setCookies) {
        responseHeaders.append("set-cookie", cookie);
      }
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });
  }

  return response;
}
