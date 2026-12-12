import { test } from "node:test";
import assert from "node:assert/strict";
import { canMap, routeFlows } from "../src/map3d.js";
import { project } from "../src/camera3d.js";

const pair = { fact: "route_monthly", dimensions: ["origin_city", "destination_city"], measures: ["route_pax"] };
const row = (o, d, v) => ({ origin_city: o, destination_city: d, route_pax: v });
const rows = [row("Delhi", "Mumbai", 100), row("Mumbai", "Delhi", 80), row("Delhi", "Pune", 30), row("Pune", "Delhi", null), row("Hyderabad", "Hyderabad", 2), row("Delhi", "Atlantis", 9)];

test("the map is offered only when a chart has both ends of a domestic trip", () => {
  assert.ok(canMap(pair));
  assert.ok(canMap({ ...pair, dimensions: ["destination", "origin"] }));
  assert.ok(canMap({ ...pair, dimensions: ["route"] }));
  for (const dimensions of [[], ["origin"], ["origin", "origin_city"], ["route", "fy"]]) assert.ok(!canMap({ ...pair, dimensions }));
  assert.ok(!canMap({ ...pair, fact: "intl_citypair_quarterly" }));
});

test("directions add up, city totals count both ends, gaps and unknown places are handled", () => {
  const r = routeFlows(pair, rows, "route_pax");
  assert.deepEqual(r.flows.map((f) => [f.name, f.value]), [["Delhi – Mumbai", 180], ["Delhi – Pune", 30]]);
  assert.deepEqual(r.cities.map((c) => [c.name, c.total]), [["Delhi", 210], ["Mumbai", 180], ["Pune", 30], ["Hyderabad", 2]]);
  assert.deepEqual(r.missing, ["Atlantis"]);
  assert.deepEqual(routeFlows(pair, rows, "route_pax", true).flows.map((f) => [f.name, f.value]), [["Delhi → Mumbai", 100], ["Mumbai → Delhi", 80], ["Delhi → Pune", 30]]);
});

test("route labels split into two places; labels sharing an airport do not hide each other", () => {
  const r = routeFlows({ ...pair, dimensions: ["route"] }, [{ route: "Ajmer – Delhi", route_pax: 5 }, { route: "Delhi – Kishangarh", route_pax: 4 }], "route_pax");
  assert.equal(r.flows.length, 2);
  assert.equal(new Set(r.cities.map((c) => `${c.x},${c.z}`)).size, 3);
});

test("camera: north is up, east is right, height is up", () => {
  const v = { yaw: 0, pitch: 0.8, dist: 60, tx: 0, tz: 0 }, at = (...p) => project(v, 1000, 600, ...p);
  assert.ok(at(0, 0, 5)[1] < at(0, 0, 0)[1] && at(5, 0, 0)[0] > at(0, 0, 0)[0] && at(0, 3, 0)[1] < at(0, 0, 0)[1]);
});
