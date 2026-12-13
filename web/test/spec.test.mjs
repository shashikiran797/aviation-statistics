import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileSpec, SpecError } from "../src/spec.js";

const vec = JSON.parse(readFileSync(new URL("../../tests/vectors/spec_cases.json", import.meta.url)));
const catalog = JSON.parse(readFileSync(new URL("../../tests/vectors/catalog.json", import.meta.url)));

for (const c of vec.cases) {
  test(`spec vector: ${c.name}`, () => {
    if (c.error) assert.throws(() => compileSpec(catalog, c.spec), SpecError);
    else assert.equal(compileSpec(catalog, c.spec), c.sql);
  });
}

import { tablesFor } from "../src/spec.js";
import { encodeChart, decodeChart } from "../src/store.js";

test("tablesFor: a fact and the dimension tables it joins, nothing else", () => {
  const [factId, fact] = Object.entries(catalog.facts)[0];
  const t = tablesFor(catalog, factId);
  assert.ok(t.includes(fact.table));
  for (const [, [, table]] of Object.entries(fact.joins)) assert.ok(t.includes(table));
  assert.equal(new Set(t).size, t.length);
  assert.ok(t.length < Object.keys(catalog.tables).length);
  assert.equal(tablesFor(catalog, "nope"), null);
});

test("chart link payload round-trips, including non-ASCII filter values", () => {
  const spec = { fact: "airline_monthly", dimensions: ["fy"], measures: ["pax"], filters: [{ dim: "airline", op: "in", values: ["Air India – Ltd", "आकाश"] }] };
  assert.deepEqual(decodeChart(encodeChart(spec, "Pax – by year", "flat")), { spec, title: "Pax – by year", view: "flat" });
  assert.deepEqual(decodeChart(encodeChart(spec)), { spec, title: "", view: null });
  assert.match(encodeChart(spec), /^[A-Za-z0-9_-]+$/);            // safe in a URL fragment
});

test("chart link payload: garbage is rejected, not thrown", () => {
  for (const bad of ["", "!!", "e30", encodeChart({ fact: 1 })]) assert.equal(decodeChart(bad), null);
});
