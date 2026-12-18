import test from "node:test";
import assert from "node:assert/strict";
import { canTreemap, squarify, treemapTiles } from "../src/treemap-data.js";

const spec = { dimensions: ["airline"], measures: ["aircraft"] };
const rows = [{ airline: "A", aircraft: 50 }, { airline: "B", aircraft: 30 }, { airline: "C", aircraft: 15 }, { airline: "D", aircraft: 5 }, { airline: "E", aircraft: 0 }, { airline: "F", aircraft: null }];

test("a treemap needs exactly one dimension and a measure", () => {
  assert.ok(canTreemap(spec));
  assert.ok(canTreemap({ dimensions: ["a"], measures: ["m", "n"] }));
  assert.ok(!canTreemap({ dimensions: ["a", "b"], measures: ["m"] }));
  assert.ok(!canTreemap({ dimensions: [], measures: ["m"] }));
  assert.ok(!canTreemap({ dimensions: ["a"], measures: [] }));
});
test("tiles are sorted largest first and zero or missing values are dropped", () => {
  const t = treemapTiles(spec, rows);
  assert.deepEqual(t.tiles.map((x) => x.name), ["A", "B", "C", "D"]);
  assert.equal(t.total, 100);
  assert.equal(t.dropped, 2);
  assert.equal(t.tiles[0].share, 0.5);
});
test("the layout fills the box and each area is proportional to its value", () => {
  const { tiles } = treemapTiles(spec, rows);
  const out = squarify(tiles, 400, 300);
  assert.equal(out.length, 4);
  const area = (t) => t.w * t.h;
  assert.ok(Math.abs(out.reduce((s, t) => s + area(t), 0) - 120000) < 1e-6);
  for (const t of out) {
    assert.ok(Math.abs(area(t) - t.value * 1200) < 1e-6);
    assert.ok(t.x >= -1e-9 && t.y >= -1e-9 && t.x + t.w <= 400 + 1e-9 && t.y + t.h <= 300 + 1e-9);
  }
  for (const a of out) for (const b of out) if (a !== b) assert.ok(a.x + a.w <= b.x + 1e-9 || b.x + b.w <= a.x + 1e-9 || a.y + a.h <= b.y + 1e-9 || b.y + b.h <= a.y + 1e-9, "tiles overlap");
});
test("empty input gives an empty layout", () => {
  assert.deepEqual(squarify([], 100, 100), []);
});
