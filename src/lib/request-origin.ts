// Origin publik request untuk link yang dikirim ke pelanggan
// (tracking WhatsApp). Di belakang proxy Pages Function
// (functions/api/[[path]].ts), request.url di Worker menunjuk
// kasku.waroengary.workers.dev, sedangkan pelanggan membuka
// ayamary.pages.dev; proxy meneruskan host aslinya lewat
// x-forwarded-host. Hanya host *.pages.dev yang dipercaya dari
// header itu (header bisa dipalsukan pengirim langsung ke Worker);
// host lain jatuh kembali ke origin request sendiri.
export function publicRequestOrigin(request: Request): string {
  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedHost && /^[a-z0-9-]+\.pages\.dev$/.test(forwardedHost)) {
    return `https://${forwardedHost}`;
  }
  return new URL(request.url).origin;
}
