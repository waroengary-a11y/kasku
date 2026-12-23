// Uji multi-kasir (23 Des 2026): kasir boleh login/shift bersamaan.
// Jalankan: npx tsx scripts/test-multi-kasir.ts
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { pickOwnActiveShift, shiftLockKey } from "../src/lib/pos-shift-core";

let passed = 0;
function check(name: string, fn: () => void) { fn(); passed++; console.log(`ok - ${name}`); }

check("kunci shift beda per kasir, sama untuk kasir yang sama", () => {
  assert.notEqual(shiftLockKey("toko", "kasirA"), shiftLockKey("toko", "kasirB"));
  assert.equal(shiftLockKey("toko", "kasirA"), shiftLockKey("toko", "kasirA"));
});
check("dua shift terbuka bersamaan: masing-masing ketemu shiftnya", () => {
  const shifts = [
    { id: "sA", cashierId: "kasirA", status: "OPEN" },
    { id: "sB", cashierId: "kasirB", status: "OPEN" },
  ];
  assert.equal(pickOwnActiveShift(shifts, "kasirA")?.id, "sA");
  assert.equal(pickOwnActiveShift(shifts, "kasirB")?.id, "sB");
  assert.equal(pickOwnActiveShift(shifts, "kasirC"), null);
});
check("shift lama kunci companyId polos tetap milik kasirnya", () => {
  const shifts = [{ id: "lama", cashierId: "kasirA", status: "OPEN", registerLockKey: "toko" }];
  assert.equal(pickOwnActiveShift(shifts, "kasirA")?.id, "lama");
  assert.equal(pickOwnActiveShift(shifts, "kasirB"), null);
});
check("login tidak menendang: tidak ada increment sessionVersion/tutup shift di login", () => {
  const login = readFileSync("src/app/api/auth/login/route.ts", "utf8");
  assert.ok(!login.includes("sessionVersion: { increment"));
  assert.ok(!login.includes("tertendang"));
  assert.ok(!login.includes("cashierShift.update"));
});
check("sesi lama tetap valid: getSession tidak membandingkan sv", () => {
  const auth = readFileSync("src/lib/auth.ts", "utf8");
  assert.ok(!auth.includes("membership.sessionVersion"));
  assert.ok(!auth.includes("session.sv ?? 0) !=="));
});
console.log(`${passed} tes multi-kasir lolos`);
