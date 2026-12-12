import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// These modules also draw, so they import the browser libraries. Node cannot fetch those; the functions tested here do not need them.
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, next) { return /libs\\.js$/.test(s) ? { url: "data:text/javascript,export const Plot={},duckdb={},d3={};export const source=''", shortCircuit: true } : next(s, c); }`));
const f = await import("../src/facts.js");
const { digest, sentences } = await import("../src/changes.js");
const { faceOff } = await import("../src/compare.js");
const { drawScore, streak, makeQuiz } = await import("../src/quiz.js");
const { monthFrames, between } = await import("../src/map3d.js");
const { parsePath, path } = await import("../src/pages.js");

const months = f.monthsFrom(201901, 202012), published = new Set(months);
const flat = (v, from = 201901, to = 202012) => new Map(f.monthsFrom(from, to).map((k) => [k, v]));

test("months step across years", () => {
  assert.equal(f.shift(202001, -1), 201912);
  assert.equal(f.shift(201911, 14), 202101);
  assert.equal(months.length, 24);
});

test("last 12 months: an unpublished month is left out of both years", () => {
  const s = flat(100, 201901, 201912); for (const k of f.monthsFrom(202001, 202012)) s.set(k, 110);
  assert.deepEqual(f.lastYear(s, 202012, published).total, 1320);
  const gap = new Set(published); gap.delete(201906);
  const y = f.lastYear(s, 202012, gap);
  assert.equal(y.total, 1320);
  assert.ok(Math.abs(y.change - 0.1) < 1e-9);
  assert.equal(f.lastYear(flat(5, 202001), 202012, published).change, null);
});

test("city traffic counts arrivals and departures; monthly rows break where nothing was published", () => {
  const c = f.citySeries(new Map([["A – B", new Map([[202001, 5]])], ["A – C", new Map([[202001, 7]])]]));
  assert.deepEqual([c.get("A").get(202001), c.get("B").get(202001)], [12, 5]);
  const rows = f.monthlyRows(new Map([[202001, 5], [202004, 6]]), new Set([202001, 202003, 202004]), "v");
  assert.deepEqual(rows.map((r) => r.v), [5, null, 0, 6]);
});

test("seasonality needs unbroken service", () => {
  const s = flat(100); for (const k of [201905, 202005]) s.set(k, 200);
  const r = f.seasonality(s, 202012, published, 2);
  assert.equal(r.reduce((a, b) => (b.index > a.index ? b : a)).month, 5);
  s.delete(202003);
  assert.equal(f.seasonality(s, 202012, published, 2), null);
});

test("domestic total falls back to route totals only where airlines are clearly short or absent", () => {
  const t = f.domesticTotal(new Map([[1, 100], [2, 80]]), new Map([[1, 101], [2, 100], [3, 0]]));
  assert.deepEqual([...t], [[1, 100], [2, 100], [3, 0]]);
});

test("what changed: movers, started, stopped, records", () => {
  const map = new Map([["up", flat(10000, 201801)], ["down", flat(9000)], ["new", new Map([[202012, 700]])], ["gone", flat(800, 201901, 202011)], ["tiny", new Map([[202012, 499]])]]);
  map.get("up").set(202012, 12000); map.get("down").set(202012, 8000);
  const c = f.monthChanges(map, 202012, published);
  assert.deepEqual([c.up[0].name, c.up[0].diff, c.down[0].name, c.down[0].diff], ["up", 2000, "down", -1000]);
  assert.deepEqual([c.started.map((s) => s.name), c.stopped.map((s) => s.name)], [["new"], ["gone"]]);
  assert.deepEqual(f.records(map, 202012).map((r) => [r.name, r.before.value]), [["up", 10000]]);
});

test("summary sentences and the missing-airline gap", () => {
  const dom = new Map([["X", flat(600)], ["Y", flat(400)]]); dom.get("X").set(202012, 700); dom.get("Y").set(202012, 300);
  const F = { published: { airlines: published, routes: new Set() }, domestic: dom, airline: dom, nationalAir: { Domestic: f.sumSeries(dom.values()), International: flat(50) }, routes: new Map(), cities: new Map() };
  const s = sentences(digest(F, 202012));
  assert.match(s[0], /1K domestic passengers in Dec 2020, the same as a year earlier/);
  assert.match(s[2], /X gained the most domestic market share \(60.0% to 70.0%\); Y lost the most/);
  const gap = digest(F, 202012, { airline: "Y", from: 201911, to: 201912 });
  assert.ok(Number.isNaN(gap.airlines.find((a) => a.name === "Y").change));
  assert.equal(gap.international.change, null);
});

test("head to head bolds a winner only for like with like", () => {
  const side = (...metrics) => ({ metrics });
  const m = (id, value, note, better = "high") => ({ id, label: id, value, text: String(value), note, better });
  const r = faceOff(side(m("pax", 5), m("fleet", 9, "FY 2024-25"), m("month", 1, "", null)), side(m("pax", 4), m("fleet", 3, "FY 2017-18"), m("month", 2, "", null), m("only", 1)));
  assert.deepEqual(r.map((x) => [x.id, x.win]), [["pax", "a"], ["fleet", null], ["month", null], ["only", null]]);
});

test("quiz scoring and streaks", () => {
  assert.equal(drawScore([10, 20], [10, 20], 20), 100);
  assert.equal(drawScore([20, 20], [0, 0], 20), 0);
  assert.equal(streak({ "2026-02-28": [], "2026-03-01": [], "2026-03-02": [] }, "2026-03-03"), 3);
  assert.equal(streak({ "2026-03-01": [] }, "2026-03-03"), 0);
});

test("the day's quiz is the same for everyone and always answerable", () => {
  const pub = new Set(f.monthsFrom(201504, 202608)), many = (n, p) => new Map(Array.from({ length: n }, (_, i) => [`${p}${i}`, new Map([...pub].map((k) => [k, 1000 + i]))]));
  const F = { span: { routes: { last: 202608 } }, published: { routes: pub, airlines: pub }, routes: many(20, "r"), cities: many(20, "c"), airline: many(8, "a") };
  assert.deepEqual(makeQuiz(F, "2026-01-01"), makeQuiz(F, "2026-01-01"));
  const airlines = new Set();
  for (let d = 0; d < 40; d++) {
    const q = makeQuiz(F, `day ${d}`); airlines.add(q[0].answer);
    for (const x of q.slice(0, 2)) { assert.equal(new Set(x.options).size, 4); assert.ok(x.options.includes(x.answer)); }
    assert.ok(q[2].known > 0 && q[2].known < q[2].years.length);
  }
  assert.ok(airlines.size > 4);
});

test("map frames: one per month, unpublished months marked, tween in between", () => {
  const spec = { fact: "route_monthly", dimensions: ["origin_city", "destination_city"], measures: ["route_pax"] };
  const row = (m, v) => ({ origin_city: "Delhi", destination_city: "Pune", route_pax: v, period: new Date(Date.UTC(2019, m, 1)) });
  const fr = monthFrames(spec, [row(0, 100), row(1, 200), row(3, 50)], "route_pax");
  assert.equal(fr.length, 4);
  assert.equal(fr[2].data, null);
  assert.equal(between(fr, 0.5).flows[0].value, 150);
  assert.equal(between(fr, 1).flows[0].value, 200);
  const hole = between(fr, 2);
  assert.ok(hole.stale && hole.flows[0].value === 200);
  assert.ok(!between(fr, 3).stale);
});

test("page addresses survive names with dashes and spaces", () => {
  assert.deepEqual(parsePath(path("look", "route", "Delhi – Mumbai")), ["look", "route", "Delhi – Mumbai"]);
  assert.equal(parsePath("#d=abc"), null);
});
