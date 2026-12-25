// Origin publik self order pelanggan (menu, checkout, tracking
// WhatsApp, halaman sukses). Perintah user 2026-12-26: self order
// HANYA dilayani Worker; Pages (ayamary.pages.dev) tidak melayani
// self order. Karena itu origin link pelanggan SELALU host Worker,
// termasuk request merchant yang masuk lewat proxy Pages Function
// (x-forwarded-host pages.dev sengaja TIDAK dipercaya lagi di sini).
export const WORKER_ORIGIN = "https://kasku.waroengary.workers.dev";

export function publicRequestOrigin(_request?: Request): string {
  return WORKER_ORIGIN;
}
