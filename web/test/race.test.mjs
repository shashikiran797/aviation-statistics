import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSeries, valueAt, spread, raceSql, canAnimate, chartSeries } from "../src/race.js";

test("series are summed by state, ranked by the last year, gaps are zero", () => {
  const rows = [
    { year: 2016, partner: "Delhi", pax: 10 }, { year: 2017, partner: "Delhi", pax: 20 },
    { year: 2017, partner: "Delhi NCR (Hindon)", pax: 5 }, { year: 2017, partner: "Kochi", pax: 30 },
    { year: 2016, partner: "Patna", pax: 99 }, { year: 2015, partner: "Kochi", pax: 1000 },
  ];
  const s = buildSeries(rows, [2016, 2017], "state", 2);
  assert.deepEqual(s.map((x) => [x.name, x.values]), [["Kerala", [0, 30]], ["Delhi NCR", [10, 25]]]);
  assert.equal(buildSeries(rows, [2016, 2017], "city", 9).length, 4);
});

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

test("city names are quoted safely", () => assert.ok(raceSql("O'Hare").includes("'O''Hare'")));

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
