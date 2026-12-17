import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { filterArticles, byDay, tagsOf, yearsToLoad } from "../src/news-data.js";

const arts = [
  { id: "a", title: "IndiGo orders jets", source: "Reuters", published: "2026-12-17", summary: "A big order.", airlines: ["IndiGo"], airports: ["DEL"], cities: ["Delhi"], topics: ["fleet"] },
  { id: "b", title: "Fog in Delhi", source: "Mint", published: "2026-12-17", summary: "Flights delayed.", airlines: [], airports: ["DEL"], cities: ["Delhi"], topics: ["disruption"] },
  { id: "c", title: "Pune runway", source: "Hindu", published: "2026-12-10", summary: "Closed for repairs.", airlines: [], airports: [], cities: ["Pune"], topics: ["airports"] },
];
const manifest = { years: { 2026: 3, 2025: 40, 2024: 10 }, airlines: { IndiGo: { look: "airline" } }, airports: { DEL: { city: "Delhi" } }, topics: { fleet: { label: "Fleet" } } };

test("filters combine, and text search needs every word", () => {
  assert.deepEqual(filterArticles(arts, { airport: "DEL" }).map((a) => a.id), ["a", "b"]);
  assert.deepEqual(filterArticles(arts, { airport: "DEL", topic: "fleet" }).map((a) => a.id), ["a"]);
  assert.deepEqual(filterArticles(arts, { q: "delayed flights" }).map((a) => a.id), ["b"]);
  assert.deepEqual(filterArticles(arts, { q: "reuters" }).map((a) => a.id), ["a"]);
  assert.equal(filterArticles(arts, { city: "Mumbai" }).length, 0);
  assert.equal(filterArticles(arts, {}).length, 3);
});

test("grouping by day keeps order", () => {
  const g = byDay(arts);
  assert.deepEqual(g.map((d) => [d.day, d.items.length]), [["2026-12-17", 2], ["2026-12-10", 1]]);
});

test("tags: an airport's city is not repeated; airlines carry their statistics link", () => {
  const t = tagsOf(arts[0], manifest);
  assert.deepEqual(t.map((x) => `${x.kind}:${x.name}`), ["airline:IndiGo", "airport:DEL", "topic:fleet"]);
  assert.equal(t[0].look, "airline");
  assert.equal(t[2].label, "Fleet");
  assert.deepEqual(tagsOf(arts[2], manifest).map((x) => x.kind), ["city", "topic"]);
});

test("years load newest first until there are enough, skipping loaded ones", () => {
  assert.deepEqual(yearsToLoad(manifest, 40), ["2026", "2025"]);
  assert.deepEqual(yearsToLoad(manifest, 40, ["2026"]), ["2025"]);
  assert.deepEqual(yearsToLoad(manifest, 1000), ["2026", "2025", "2024"]);
  assert.deepEqual(yearsToLoad(manifest, 2, ["2026", "2025"]), []);
});

test("the built manifest and the latest year agree", () => {
  const dir = new URL("../data/news/", import.meta.url);
  const m = JSON.parse(readFileSync(new URL("manifest.json", dir)));
  let n = 0;
  for (const [y, count] of Object.entries(m.years)) { const rows = JSON.parse(readFileSync(new URL(`${y}.json`, dir))); assert.equal(rows.length, count); n += rows.length; }
  assert.equal(n, m.total);
});
