import test from "node:test";
import assert from "node:assert/strict";
import { canQuadrant, median, percentRank, quadrantDots } from "../src/quadrant-data.js";

test("percentile rank puts the median at 50 and shares ties", () => {
  assert.deepEqual(percentRank([10, 20, 30]), [0, 50, 100]);
  assert.deepEqual(percentRank([5, 5, 9]), [25, 25, 100]);
  assert.deepEqual(percentRank([1, null, 3]), [0, null, 100]);
  assert.deepEqual(percentRank([7]), [50]);
});
test("median ignores gaps", () => {
  assert.equal(median([1, 3, null, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.ok(Number.isNaN(median([])));
});
test("a quadrant needs one or two dimensions and at least two measures", () => {
  assert.ok(canQuadrant({ dimensions: ["airline"], measures: ["a", "b"] }));
  assert.ok(canQuadrant({ dimensions: ["airline", "airline_type"], measures: ["a", "b", "c"] }));
  assert.ok(!canQuadrant({ dimensions: ["airline"], measures: ["a"] }));
  assert.ok(!canQuadrant({ dimensions: [], measures: ["a", "b"] }));
  assert.ok(!canQuadrant({ dimensions: ["a", "b", "c"], measures: ["a", "b"] }));
});
test("dots are split into zones at the median; dots without both measures are dropped", () => {
  const spec = { dimensions: ["airline"], measures: ["x", "y"] };
  const rows = [{ airline: "A", x: 1, y: 1 }, { airline: "B", x: 9, y: 9 }, { airline: "C", x: 1, y: 9 }, { airline: "D", x: 9, y: 1 }, { airline: "E", x: 5, y: null }];
  const q = quadrantDots(spec, rows);
  assert.equal(q.dropped, 1);
  assert.deepEqual(q.counts, { tr: 1, tl: 1, br: 1, bl: 1 });
  assert.equal(quadrantDots(spec, rows, { rank: true }).mx, 50);
});
