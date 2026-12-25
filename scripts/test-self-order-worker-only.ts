// Uji self order hanya di Worker (perintah user 2026-12-26):
// Pages root bukan menu, tracking Pages -> Worker, API publik
// self order lewat proxy Pages ditolak, link WA selalu Worker.
// Jalankan: npx tsx scripts/test-self-order-worker-only.ts
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { publicRequestOrigin, WORKER_ORIGIN } from "../src/lib/request-origin";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

check("origin WA/tracking selalu Worker walau request lewat Pages", () => {
  const viaPages = new Request("https://kasku.waroengary.workers.dev/api/self-order/orders", {
    headers: { "x-forwarded-host": "ayamary.pages.dev" },
  });
  assert.equal(publicRequestOrigin(viaPages), WORKER_ORIGIN);
  assert.equal(WORKER_ORIGIN, "https://kasku.waroengary.workers.dev");
  assert.equal(
    `${publicRequestOrigin(viaPages)}/tracking/abc`,
    "https://kasku.waroengary.workers.dev/tracking/abc"
  );
});

check("root Pages bukan menu self order, redirect login/home", () => {
  const root = read("pages-app/app/page.tsx");
  assert.ok(!root.includes("SelfOrderClient"));
  assert.ok(root.includes("/api/auth/session"));
  assert.ok(root.includes('"/home/"'));
  assert.ok(root.includes('"/login/"'));
});

check("root Worker tetap menu self order", () => {
  assert.ok(read("src/app/page.tsx").includes("SelfOrderClient"));
});

check("tracking Pages dialihkan ke Worker token sama", () => {
  const build = read("scripts/build-pages.mjs");
  assert.ok(
    build.includes(
      "/tracking/* https://kasku.waroengary.workers.dev/tracking/:splat 302"
    )
  );
  const shell = read("pages-app/app/tracking/page.tsx");
  assert.ok(!shell.includes("TrackingClient"));
  assert.ok(shell.includes("WORKER_ORIGIN"));
});

check("proxy Pages menolak checkout/menu/tracking publik, merchant lewat", () => {
  const proxy = read("functions/api/[[path]].ts");
  assert.ok(proxy.includes('method === "POST" && pathname === "/api/self-order/orders"'));
  assert.ok(proxy.includes('pathname === "/api/self-order/menu"'));
  assert.ok(proxy.includes("self-order\\/tracking"));
  // GET orders (Pesanan Masuk) tidak ikut diblokir: blokir hanya POST.
  assert.ok(!proxy.includes('method === "GET" && pathname === "/api/self-order/orders"'));
});

check("tautan Lacak Pesanan halaman sukses absolut Worker", () => {
  const client = read("src/components/SelfOrderClient.tsx");
  assert.ok(client.includes("${WORKER_ORIGIN}/tracking/${orderResult.trackingToken}"));
});

console.log(`\n${passed} tes lolos`);
