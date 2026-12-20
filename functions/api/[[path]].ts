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
}

const DEFAULT_API_ORIGIN = "https://kasku.waroengary.workers.dev";

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const incoming = new URL(request.url);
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
