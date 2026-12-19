import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

test("every app module is preloaded and precached", () => {
  const html = read("../index.html"), sw = read("../sw.js");
  for (const f of readdirSync(new URL("../src/", import.meta.url)).filter((f) => f.endsWith(".js"))) {
    assert.ok(html.includes(`<link rel="modulepreload" href="src/${f}">`), `index.html does not preload src/${f}`);
    assert.ok(sw.includes(`"src/${f}"`), `sw.js does not precache src/${f}`);
  }
});

test("the engine cache is named after the versions scripts/vendor.sh pins", () => {
  const sh = read("../../scripts/vendor.sh"), sw = read("../sw.js");
  const v = (name) => new RegExp(`${name}=([0-9.]+)`).exec(sh)[1];
  assert.ok(sw.includes(`"vendor-duckdb${v("DUCKDB")}-plot${v("PLOT")}-esbuild${v("ESBUILD")}"`), "bump VENDOR in web/sw.js");
  assert.ok(sw.includes(`extensions/${/EXT_VER=(v[0-9.]+)/.exec(sh)[1]}/`), "fix the extension path in web/sw.js");
});
