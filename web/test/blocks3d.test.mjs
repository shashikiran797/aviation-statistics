import { test } from "node:test";
import assert from "node:assert/strict";
import { canBlocks, canSurface, blockGrid } from "../src/blocks3d.js";

const catalog = { dimensions: { airline: { kind: "category" }, month: { kind: "category", ordered: true, values: ["Apr", "May", "Jan"] }, period: { kind: "time", ordered: true } } };

test("3D blocks need exactly two dimensions and a value", () => {
  assert.ok(canBlocks({ dimensions: ["a", "b"], measures: ["m"] }));
  for (const s of [{ dimensions: ["a"], measures: ["m"] }, { dimensions: ["a", "b"], measures: [] }, { measures: ["m"] }]) assert.ok(!canBlocks(s));
});

test("natural order is kept, other dimensions are ranked and cut, null is a gap and zero is a block", () => {
  const rows = [["A", "Jan", 1], ["B", "Apr", 9], ["B", "Jan", 0], ["C", "May", 5], ["A", "Apr", null]].map(([airline, month, m]) => ({ airline, month, m }));
  const g = blockGrid({ dimensions: ["month", "airline"] }, rows, catalog, "m", 2);
  assert.deepEqual(g.xs.map((x) => x.name), ["Apr", "May", "Jan"]);
  assert.deepEqual(g.zs.map((z) => z.name), ["B", "C"]);
  assert.equal(g.hidden, 1);
  assert.equal(g.max, 9);
  assert.deepEqual(g.cells.map((c) => [c.x.name, c.z.name, c.value]), [["Apr", "B", 9], ["Jan", "B", 0], ["May", "C", 5]]);
});

test("a month missing from the data keeps its place on the floor", () => {
  const g = blockGrid({ dimensions: ["period", "airline"] }, [{ period: "2019-05-01", airline: "A", m: 1 }, { period: "2019-07-01", airline: "A", m: 2 }], catalog, "m");
  assert.equal(g.xs.length, 3);
  assert.equal(g.cells.length, 2);
});

test("a surface is offered only for month x fiscal year", () => {
  const s = (...dimensions) => canSurface({ dimensions, measures: ["m"] });
  assert.ok(s("month", "fy") && s("fy", "month"));
  assert.ok(!s("fy", "quarter") && !s("month", "airline") && !s("month"));
});
