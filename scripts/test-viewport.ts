// Uji penentu tampilan Beranda owner dari lebar viewport.
// Jalankan: npx tsx scripts/test-viewport.ts
import assert from "node:assert";
import {
  homePayloadCacheKey,
  isMobileViewportWidth,
  MOBILE_VIEWPORT_MAX_WIDTH,
} from "../src/lib/viewport";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

check("lebar HP selalu mobile gaya APK", () => {
  assert.equal(isMobileViewportWidth(360), true);
  assert.equal(isMobileViewportWidth(390), true);
  assert.equal(isMobileViewportWidth(430), true);
});

check("batas 1023 mobile, 1024 desktop", () => {
  assert.equal(MOBILE_VIEWPORT_MAX_WIDTH, 1023);
  assert.equal(isMobileViewportWidth(1023), true);
  assert.equal(isMobileViewportWidth(1024), false);
});

check("lebar desktop tetap widget desktop", () => {
  assert.equal(isMobileViewportWidth(1280), false);
  assert.equal(isMobileViewportWidth(1440), false);
});

check("kunci cache payload v2 memisahkan mobile dan desktop", () => {
  const mobile = homePayloadCacheKey("u1", "c1", "mobile");
  const desktop = homePayloadCacheKey("u1", "c1", "desktop");
  assert.notEqual(mobile, desktop);
  assert.match(mobile, /^home-payload:v2:/);
  // Kunci lama tanpa v2 tidak pernah sama, jadi payload desktop
  // dari cache lama tidak bisa menahan tampilan di HP.
  assert.notEqual(mobile, "home-payload:u1:c1:desktop");
  assert.notEqual(mobile, "home-payload:u1:c1:mobile");
});

console.log(`${passed} tes viewport lolos`);
