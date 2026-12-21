import { test } from "node:test";
import assert from "node:assert/strict";
import { valueAt, spread, yRange, canAnimate, chartSeries } from "../src/race.js";

test("interpolation hits every yearly value and never overshoots", () => {
  const v = [0, 100, 100, 20, 500];
  v.forEach((x, i) => assert.ok(Math.abs(valueAt(v, i) - x) < 1e-9));
  for (let t = 0; t <= 4; t += 0.01) {
    const i = Math.min(Math.floor(t), 3), y = valueAt(v, t);
    assert.ok(y >= Math.min(v[i], v[i + 1]) - 1e-9 && y <= Math.max(v[i], v[i + 1]) + 1e-9, `t=${t} y=${y}`);
  }
});

test("labels never overlap and stay in bounds", () => {
  const out = spread([500, 498, 497, 10, 499], 50, 0, 500);
  const s = [...out].sort((a, b) => a - b);
  s.slice(1).forEach((y, i) => assert.ok(y - s[i] >= 50));
  assert.ok(s[0] >= 0 && s.at(-1) <= 500);
});

test("only charts with a timeline can be animated", () => {
  const ok = (dimensions, extra = {}) => canAnimate({ dimensions, measures: ["pax"], ...extra });
  assert.ok(ok(["period"]) && ok(["fy", "segment"]) && ok(["airline", "quarter"]));
  assert.ok(!ok(["airline"]) && !ok([]) && !ok(["month", "fy"]) && !ok(["fy"], { viz: "table" }));
});

test("missing months stay gaps and are never interpolated", () => {
  const spec = { dimensions: ["period"], measures: ["pax"] };
  const rows = [{ period: Date.UTC(2020, 0), pax: 5 }, { period: Date.UTC(2020, 1), pax: 7 }, { period: Date.UTC(2020, 4), pax: 9 }];
  const { labels, series } = chartSeries(spec, rows, "pax");
  assert.equal(labels.length, 5);
  assert.deepEqual(series[0].values, [5, 7, null, null, 9]);
  assert.equal(valueAt(series[0].values, 2.5), null);
  assert.equal(valueAt(series[0].values, 1.5), null);
  assert.equal(valueAt(series[0].values, 4), 9);
  assert.ok(valueAt(series[0].values, 0.5) > 5);
});

test("partial years are dropped and series ranked by total", () => {
  const spec = { dimensions: ["fy", "segment"], measures: ["pax"] };
  const rows = [
    { fy: "2024-25", segment: "A", pax: 1 }, { fy: "2024-25", segment: "B", pax: 10 },
    { fy: "2025-26", segment: "A", pax: 2 }, { fy: "2025-26", segment: "B", pax: 20 }, { fy: "2026-27", segment: "A", pax: 999 },
  ];
  const { labels, series } = chartSeries(spec, rows, "pax", ["2026-27"]);
  assert.deepEqual(labels, ["2024-25", "2025-26"]);
  assert.deepEqual(series.map((s) => [s.name, s.values]), [["B", [10, 20]], ["A", [1, 2]]]);
});

test("the y axis reaches down to losses, and stays at zero otherwise", () => {
  const [lo, hi] = yRange([-4000, 8000], true);
  assert.ok(lo < -4000 && hi > 8000);
  assert.equal(yRange([3, 9], true)[0], 0);
  assert.ok(yRange([-9, -3], true)[1] > 0);
});

test("a top-N chart re-ranks at every step", () => {
  const spec = { dimensions: ["fy", "airline"], measures: ["pax"], top: { dim: "airline", measure: "pax", n: 2 } };
  const rows = [
    { fy: "a", airline: "Old", pax: 9 }, { fy: "a", airline: "Mid", pax: 5 }, { fy: "a", airline: "New", pax: 1 },
    { fy: "b", airline: "Old", pax: 2 }, { fy: "b", airline: "Mid", pax: 5 }, { fy: "b", airline: "New", pax: 8 },
  ];
  const { series } = chartSeries(spec, rows, "pax");
  const v = Object.fromEntries(series.map((s) => [s.name, s.values]));
  assert.deepEqual(v, { Mid: [5, 5], Old: [9, null], New: [null, 8] });
});
