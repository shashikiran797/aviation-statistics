import test from "node:test";
import assert from "node:assert/strict";
import { viewPath, viewUrl, trackView, analyticsLive } from "../src/analytics.js";

test("view paths leave out what the visitor built", () => {
  assert.equal(viewPath("dash", ""), "/");
  assert.equal(viewPath("dash", "#d=eyJuIjoi"), "/shared");
  assert.equal(viewPath("chart", "#/chart/eyJzIjp7"), "/chart");
  assert.equal(viewPath("look", "#/look/city/Pune"), "/look/city/Pune");
  assert.equal(viewPath("cat", "#/look/city/Pune"), "/catalog");
  assert.equal(viewPath("nonsense", "#/nonsense/secret"), "/");
});

test("the URL keeps the site folder and only campaign parameters", () => {
  const loc = { origin: "https://x.github.io", pathname: "/aviation-statistics/", search: "?skin=radar&utm_source=a", hash: "#/quiz" };
  assert.equal(viewUrl(loc, "quiz"), "https://x.github.io/aviation-statistics/quiz?utm_source=a");
});

test("a generated page is reported at its own address", () => {
  const loc = { origin: "https://x.in", pathname: "/a/route/delhi-mumbai/", search: "?q=1", hash: "" };
  assert.equal(viewUrl(loc, "static"), "https://x.in/a/route/delhi-mumbai/");
});

test("nothing happens off the live site", () => {
  assert.equal(analyticsLive(), false);
  assert.doesNotThrow(() => trackView("dash", "t"));
});
