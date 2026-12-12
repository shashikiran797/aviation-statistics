import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { THEMES, DEFAULT } from "../themes/registry.js";

test("every theme is well formed and has its files", () => {
  const ids = new Set();
  for (const t of THEMES) {
    assert.match(t.id, /^[a-z0-9-]+$/, "id is URL and path safe");
    assert.ok(!ids.has(t.id), `duplicate id ${t.id}`); ids.add(t.id);
    assert.ok(t.name && t.blurb && t.color && t.swatch.length >= 3);
    if (t.id !== DEFAULT) assert.ok(existsSync(new URL(`../themes/${t.id}/theme.css`, import.meta.url)), `${t.id}/theme.css`);
    if (t.js) assert.ok(existsSync(new URL(`../themes/${t.id}/theme.js`, import.meta.url)), `${t.id}/theme.js`);
  }
  assert.ok(ids.has(DEFAULT));
});
