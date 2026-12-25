import assert from "node:assert";
import {
  bucketIndex,
  donutSegments,
  bucketLabels,
  formatPercentId,
  percentChange,
  periodRange,
} from "../src/lib/overview-core";

assert.equal(percentChange(150, 100), 50);
assert.equal(percentChange(0, 0), 0);
assert.equal(percentChange(10, 0), null);
assert.equal(formatPercentId(12.34), "+12,3%");
assert.equal(formatPercentId(null), "baru");
assert.deepEqual(periodRange("month", "2026-12-25"), {
  from: "2026-12-01",
  to: "2026-12-25",
  prevFrom: "2026-11-01",
  prevTo: "2026-11-30",
});
assert.deepEqual(periodRange("day", "2026-12-01"), {
  from: "2026-12-01",
  to: "2026-12-01",
  prevFrom: "2026-11-30",
  prevTo: "2026-11-30",
});
assert.equal(bucketLabels("month", "2026-12-25").length, 25);
assert.equal(bucketLabels("year", "2026-12-25").length, 12);
assert.equal(bucketIndex("month", "2026-12-25T10:00:00.000Z"), 24);
const segs = donutSegments([
  { name: "A", qty: 2, total: 50 },
  { name: "B", qty: 1, total: 30 },
  { name: "C", qty: 1, total: 20 },
]);
assert.equal(segs.length, 3);
assert.equal(Math.round(segs.reduce((a, x) => a + x.percent, 0)), 100);
assert.equal(segs[0].percent, 50);
assert.equal(donutSegments([]).length, 0);
console.log("10 tes overview lolos");
