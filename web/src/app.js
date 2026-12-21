import { compileSpec, tablesFor, SpecError } from "./spec.js";
import { openDb } from "./db.js";
import { renderWidget, autoTitle, label, toCsv, chooseViz, canSplit, hideTip } from "./charts.js";
import { STARTERS } from "./starter.js";
import { loadSaved, saveAll, getTheme, setTheme, encodeShare, decodeShare, encodeChart, decodeChart } from "./store.js";
import * as AI from "./ai.js";
import { trackView, openConsent, analyticsLive } from "./analytics.js";
import { initCatalog } from "./catalog.js";
import { hasPicture, widgetImage } from "./image.js";
import { chartVideoPanel, canAnimate, slug } from "./race.js";
import { canMap } from "./map3d.js";
import { canQuadrant } from "./quadrant.js";
import { canTreemap } from "./treemap.js";
import { canBlocks, canSurface, startsIn3d } from "./blocks3d.js";
import { source as libSource } from "./libs.js";
import * as Skins from "../themes/registry.js";
import { loadFacts } from "./facts.js";
import { parsePath, path } from "./pages.js";
import { lookPage } from "./profile.js";
import { changesPage } from "./changes.js";
import { storiesPage } from "./stories.js";
import { newsPage } from "./news.js";
import { comparePage } from "./compare.js";
import { quizPage } from "./quiz.js";

const FULL = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4H6a2 2 0 0 0-2 2v3M15 4h3a2 2 0 0 1 2 2v3M9 20H6a2 2 0 0 1-2-2v-3M15 20h3a2 2 0 0 0 2-2v-3"/></svg>';
const SMALL = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

const $ = (s, r = document) => r.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const FILTER_DIMS = ["fy", "segment", "airline_type", "airline", "carrier_origin", "carrier", "direction", "country", "origin", "destination", "route", "aircraft_type", "staff_category", "finance_side"];

// scripts/make_first.py precomputes this one and the front page's charts under their exact SQL
const META_SQL = "SELECT count(*) AS n, min(period) AS a, max(period) AS b FROM fact_airline_monthly JOIN dim_period USING(period_key)";
const WARMING = "The query engine is still loading in the background. Anything you change applies as soon as it is ready.";

const S = { live: false, ready: Promise.resolve(), catalog: null, db: null, base: "", dashboards: [], current: null, filters: {}, cache: new Map(), view: new Map(), draft: null, draftIdx: null, meta: null };

// ---------- boot
async function boot() {
  window.splash?.stage(1);
  const th = getTheme();
  if (th) document.documentElement.dataset.theme = th;
  const latest = await (await fetch("data/latest.json")).json();
  S.base = `data/${latest.version}`;
  // A plain visit (nothing in the address) may have its charts precomputed: then draw first and load the engine after.
  const [catalog, first] = await Promise.all([
    fetch(`${S.base}/catalog.json`).then((r) => r.json()),
    location.hash.length < 2 ? fetch(`${S.base}/first.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null,
  ]);
  S.catalog = catalog;
  // all or nothing: a file from before a change to the starter charts or the model just means an ordinary load
  const early = !!first && [META_SQL, ...STARTERS[0].widgets.map((w) => compileSpec(catalog, w.spec))].every((sql) => first[sql]);
  if (early) for (const [sql, res] of Object.entries(first)) S.cache.set(sql, { ...res, precomputed: true });
  window.splash?.stage(2);
  $("#data-meta").textContent = "Opening local query engine…";
  const all = Object.keys(S.catalog.tables);
  // A chart link only needs its own fact and dimensions: open with those, then attach the rest in the background.
  const linked = /^#\/chart\/([^/]+)/.exec(location.hash);
  const only = linked && tablesFor(S.catalog, decodeChart(decodeURIComponent(linked[1]))?.spec.fact);
  const open = () => openDb(S.base, only || all, (loaded, total) => window.splash?.bytes?.(loaded, total));
  let startEngine, engine;
  if (early) {
    // until the engine is up, anything that needs a new query waits for it
    engine = new Promise((go) => (startEngine = go)).then(open);
    S.db = Object.fromEntries(["query", "register", "attach"].map((k) => [k, (...args) => engine.then((db) => db[k](...args))]));
  } else {
    S.db = await open();
    S.live = true;
  }
  const loadMeta = async () => {
    const n = (S.cache.get(META_SQL) || await S.db.query(META_SQL)).rows[0];
    const fys = S.catalog.dimensions.fy.values;
    const mon = (v) => new Date(v).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
    S.meta = { rows: n.n, from: fys[0], to: fys.at(-1), version: latest.version, built: latest.built_at, first: mon(n.a), last: mon(n.b) };
    $("#data-meta").textContent = `DGCA air traffic statistics · ${S.meta.first} – ${S.meta.last} (latest months provisional) · ${n.n.toLocaleString()} rows · queried locally in your browser`;
  };
  S.ready = only ? S.db.attach(all).then(loadMeta) : loadMeta();
  if (!only) await S.ready;
  else S.ready.catch((e) => console.warn("background data load failed", e));
  window.splash?.stage(3);
  S.shown = "dash";
  S.dashboards = [...STARTERS, ...loadSaved()];
  const shared = decodeShare(location.hash);
  if (shared) { S.dashboards.push(shared.dash); S.filters = shared.filters; S.current = shared.dash.id; }
  else S.current = S.dashboards[0].id;
  wireChrome();
  $("#m-cookies").hidden = !analyticsLive();
  wireViews();
  renderFilters();
  renderDashSelect();
  if (parsePath(location.hash)) await showPage();
  else { trackView("dash", TITLE); await renderDashboard(); }
  window.splash?.done({ quick: early });
  await S.ready;
  if (early) {
    await new Promise((painted) => setTimeout(painted, 50));              // let the charts reach the screen first
    startEngine();
    S.db = await engine;
    S.live = true;
    if ($("#status").textContent === WARMING) $("#status").textContent = "Query engine ready.";
  }
  await initCatalog({ db: S.db, base: S.base, catalog: S.catalog, openTable });
  window.__dgca = { query: (sql) => S.db.query(sql), state: S, libs: libSource };  // test/debug hook
  document.body.dataset.ready = "1";
  navigator.serviceWorker?.ready.then((r) => r.active?.postMessage("cache-vendor"));
}

const dash = () => S.dashboards.find((d) => d.id === S.current);

// ---------- filters
function globalFilterList(fact) {
  const f = S.catalog.facts[fact];
  return Object.entries(S.filters).filter(([d, v]) => v.length && f.dimensions.includes(d)).map(([dim, values]) => ({ dim, op: "in", values }));
}
const specWithGlobals = (spec) => ({ ...spec, filters: [...(spec.filters || []), ...globalFilterList(spec.fact)] });

function valuePicker(anchor, values, selected, onChange, title) {
  document.querySelectorAll(".pop").forEach((p) => p.remove());
  const pop = el("div", { className: "pop", role: "dialog", ariaLabel: title });
  const sel = new Set(selected);
  const rows = [];
  const boxes = values.map((v) => {
    const cb = el("input", { type: "checkbox", checked: sel.has(v) });
    cb.addEventListener("change", () => { cb.checked ? sel.add(v) : sel.delete(v); onChange([...values].filter((x) => sel.has(x))); });
    const lab = el("label", {}, cb, document.createTextNode(String(v)));
    rows.push([lab, String(v).toLowerCase()]);
    return cb;
  });
  if (values.length > 25) {                                    // long lists (165 places, 1,700 routes) need a search box
    const q = el("input", { type: "search", placeholder: `Search ${values.length} values…`, ariaLabel: "Search values" });
    q.style.cssText = "width:100%;margin-bottom:6px";
    q.oninput = () => { const t = q.value.toLowerCase(); let n = 0; for (const [lab, txt] of rows) { const show = !t || txt.includes(t); lab.hidden = !show || ++n > 200; } };
    pop.append(q);
    q.oninput();
  }
  rows.forEach(([lab]) => pop.append(lab));
  const clear = el("button", { className: "ghost", textContent: "Clear" });
  clear.onclick = () => { sel.clear(); boxes.forEach((b) => (b.checked = false)); onChange([]); };
  const done = el("button", { textContent: "Done" });
  done.onclick = () => pop.remove();
  pop.append(el("div", { className: "pop-foot" }, clear, done));
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - 260)) + "px";
  pop.style.top = Math.min(r.bottom + 4, innerHeight - 200) + "px";
  (document.querySelector("dialog[open]") || document.body).append(pop);  // dialogs live in the top layer
  const close = (e) => { if (!pop.contains(e.target) && e.target !== anchor) { pop.remove(); document.removeEventListener("pointerdown", close); } };
  setTimeout(() => document.addEventListener("pointerdown", close), 0);
}

/** Filters offered = dimensions the current dashboard's facts actually have (a Routes dashboard has no 'airline'). */
function activeFilterDims() {
  const facts = new Set((dash()?.widgets || []).map((w) => w.spec.fact));
  const have = new Set([...facts].flatMap((f) => S.catalog.facts[f]?.dimensions || []));
  return FILTER_DIMS.filter((d) => have.has(d));
}

function renderFilters() {
  const box = $("#filters");
  box.replaceChildren(el("span", { className: "f-lbl", textContent: "Filters" }));
  for (const d of activeFilterDims()) {
    const dm = S.catalog.dimensions[d];
    const sel = S.filters[d] || [];
    const b = el("button", { className: "fbtn", id: `f-${d}` }, document.createTextNode(dm.label + ": "), el("b", { textContent: sel.length ? (sel.length > 2 ? `${sel.length} selected` : sel.join(", ")) : d === "airline_type" ? "Airlines (default)" : "All" }));
    b.onclick = () => valuePicker(b, dm.values, sel, (v) => { S.filters[d] = v; renderFilters(); renderDashboard(); }, dm.label);
    box.append(b);
  }
  if (Object.values(S.filters).some((v) => v.length)) {
    const c = el("button", { className: "ghost", textContent: "Clear all" });
    c.onclick = () => { S.filters = {}; renderFilters(); renderDashboard(); };
    box.append(c);
  }
}

function crossFilter(dim, value) {
  if (!FILTER_DIMS.includes(dim)) return;
  const cur = new Set(S.filters[dim] || []);
  cur.has(value) ? cur.delete(value) : cur.add(value);
  S.filters[dim] = [...cur];
  renderFilters();
  renderDashboard();
}

// ---------- dashboards
function renderDashSelect() {
  const sel = $("#dash-select");
  sel.replaceChildren(...S.dashboards.map((d) => el("option", { value: d.id, textContent: (d.starter ? "★ " : "") + d.name, selected: d.id === S.current })));
  sel.onchange = () => { S.current = sel.value; renderFilters(); renderDashboard(); };
}

function editable() {
  // starters are templates: fork on first edit
  const d = dash();
  if (!d.starter) return d;
  const copy = { id: "u" + Date.now(), name: d.name + " (my copy)", widgets: structuredClone(d.widgets) };
  S.dashboards.push(copy);
  S.current = copy.id;
  persist();
  renderDashSelect();
  return copy;
}
const persist = () => saveAll(S.dashboards.filter((d) => !d.starter && !String(d.id).startsWith("shared-")));

async function runSpec(spec, globals = true) {
  const full = globals ? specWithGlobals(spec) : spec;
  const sql = compileSpec(S.catalog, full);
  if (!S.cache.has(sql)) {
    const t0 = performance.now();
    const res = await S.db.query(sql);
    res.ms = performance.now() - t0;
    S.cache.set(sql, res);
  }
  return { sql, ...S.cache.get(sql) };
}

/** A chart's own query split by month, for the map's time slider. */
async function monthlySplit({ sort, limit, top, viz, ...spec }) {
  return (await runSpec({ ...spec, dimensions: [...spec.dimensions, "period"] })).rows;
}

/** One widget fills the window (S.full = its id). The rest of the page is switched off, not redrawn. */
let before = 0;
function markFull() {
  const on = !!S.full, root = document.documentElement;
  if (on && !root.classList.contains("has-full")) before = scrollY;
  const was = root.classList.contains("has-full");
  root.classList.toggle("has-full", on);
  for (const c of document.querySelectorAll("#grid .card")) { const me = c.id === `w-${S.full}`; c.classList.toggle("full", me); c.inert = on && !me; }
  $(".topbar").inert = $("#filters").inert = on;
  if (was && !on) scrollTo(0, before);
}
const closeMenus = () => { for (const m of document.querySelectorAll(".card-menu:not([hidden])")) { m.hidden = true; m.previousSibling.ariaExpanded = "false"; } };
const save = (blob, name) => { const a = el("a", { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); };

/** The active filters in words, for pictures and videos that leave the app. */
const filterWords = (spec, globals = true) => (globals ? specWithGlobals(spec) : spec).filters.filter((f) => f.values?.length && f.op !== "between")
  .map((f) => `${S.catalog.dimensions[f.dim].label}${f.op === "not_in" ? " not" : ""}: ${f.values.length > 3 ? `${f.values.length} selected` : f.values.join(", ")}`);

async function saveImage(w, body, globals = true) {
  const title = w.title || autoTitle(w.spec, S.catalog);
  const canvas = await widgetImage(body, { title, lines: [body.querySelector("canvas")?.dataset.caption, filterWords(w.spec, globals).join(" · ")], source: "Source: DGCA India air transport statistics" });
  save(await new Promise((done) => canvas.toBlob(done, "image/png")), `${slug(title)}.png`);
}

async function renderDashboard() {
  hideTip();
  const gen = (S.gen = (S.gen || 0) + 1);
  await S.ready;                                                           // a chart link opens before the other tables are attached
  if (gen !== S.gen) return;
  const d = dash();
  const grid = $("#grid");
  const t0 = performance.now();
  grid.replaceChildren();
  if (!S.live) $("#status").textContent = WARMING;
  if (!d.widgets.some((w) => w.id === S.full)) S.full = null;
  const cards = d.widgets.map((w, i) => {
    const body = el("div", { className: "card-body loading" });
    const tools = el("div", { className: "card-tools" });
    const mk = (txt, title, fn) => { const b = el("button", { textContent: txt, title, ariaLabel: title }); b.onclick = fn; tools.append(b); return b; };
    const card = el("article", { className: `card w-${w.w || 6}`, id: `w-${w.id}` }, el("div", { className: "card-head" }, el("div", {}, el("h3", { textContent: w.title || autoTitle(w.spec, S.catalog) }), el("p", { id: `sub-${w.id}` })), tools), body);
    if (canAnimate(w.spec)) mk("▶", "Play as video", () => openChartVideo(w));
    const own = chooseViz(w.spec, S.catalog), views = [];           // other ways to look at the same numbers
    const start = startsIn3d(w, own) && own !== "bar3d" ? "bar3d" : null;
    const shown = () => (S.view.has(w.id) ? S.view.get(w.id) : start);   // null = the flat chart
    const view = (viz, text, title) => {
      const b = mk(text, title, () => { if (shown() !== viz) S.view.set(w.id, viz); else if (viz === start) S.view.set(w.id, null); else S.view.delete(w.id); pressed(); paint(); });
      views.push([viz, b]);
    };
    const name = w.title || autoTitle(w.spec, S.catalog);
    const pressed = () => views.forEach(([viz, b]) => (b.ariaPressed = String(shown() === viz)));
    if (canSplit(w.spec, S.catalog) && own !== "multiples") view("multiples", "Split", "Toggle small multiples");
    if (canBlocks(w.spec) && !["bar3d", "surface3d", "map3d", "quadrant", "treemap"].includes(own)) view("bar3d", "3D", "Toggle 3D blocks");
    view("table", "▦", "Toggle table view");
    pressed();
    const full = mk("", "Full screen", () => { S.full = S.full === w.id ? null : w.id; markFull(); showFull(); paint(); });
    const showFull = () => { const on = S.full === w.id; full.innerHTML = on ? SMALL : FULL; full.title = full.ariaLabel = on ? "Exit full screen" : "Full screen"; };
    showFull();
    const menu = el("div", { className: "menu card-menu", hidden: true });
    const more = mk("⋯", "More", (e) => { e.stopPropagation(); const open = menu.hidden; closeMenus(); menu.hidden = !open; more.ariaExpanded = String(open); picture.hidden = !hasPicture(body); });
    more.ariaHasPopup = "true"; more.ariaExpanded = "false";
    tools.append(menu);
    const item = (text, fn) => { const b = el("button", { type: "button", textContent: text }); b.onclick = fn; menu.append(b); return b; };
    const picture = item("Download image", () => saveImage(w, body).catch((e) => { console.warn(e); $("#status").textContent = `The image could not be made: ${e.message}`; }));
    item("Download CSV", async () => { const r = await runSpec(w.spec); save(new Blob([toCsv(r.cols, r.rows)], { type: "text/csv" }), `${slug(name)}.csv`); });
    item("View SQL", async () => { const r = await runSpec(w.spec); openModal("SQL for “" + (w.title || autoTitle(w.spec, S.catalog)) + "”", el("div", {}, el("p", { className: "hint", textContent: "Generated from the chart spec – read-only. Global filters are included." }), el("pre", { textContent: r.sql }), el("details", {}, el("summary", { textContent: "Chart spec (JSON)" }), el("pre", { textContent: JSON.stringify(w.spec, null, 2) })))); });
    item("Copy chart link", () => copyChartLink(w, S.view.has(w.id) ? S.view.get(w.id) ?? "flat" : null));
    item("Edit widget", () => openBuilder(i));
    item("Remove widget", () => { const e = editable(); e.widgets = e.widgets.filter((x) => x.id !== w.id); persist(); renderDashboard(); });
    grid.append(card);
    const paint = async () => {
      try {
        const r = await runSpec(w.spec);
        if (gen !== S.gen) return;
        body.classList.remove("loading");
        const room = S.full === w.id ? innerHeight - body.getBoundingClientRect().top - 24 : 0;
        renderWidget(body, { room, spec: w.spec, cols: r.cols, rows: r.rows, catalog: S.catalog, onPick: crossFilter, timeline: () => monthlySplit(w.spec), force: views.some(([viz]) => viz === shown()) ? shown() : null });
        $(`#sub-${w.id}`).textContent = `${r.rows.length} row${r.rows.length === 1 ? "" : "s"} · ${r.ms ? r.ms.toFixed(0) + " ms" : r.precomputed ? "precomputed" : "cached"}${filterNote(w.spec)}`;
      } catch (e) {
        body.classList.remove("loading");
        body.replaceChildren(el("div", { className: "error", textContent: e.message }));
      }
    };
    return paint();
  });
  markFull();
  await Promise.all(cards);
  if (gen === S.gen && S.live) $("#status").textContent = `${d.widgets.length} widgets rendered in ${(performance.now() - t0).toFixed(0)} ms by DuckDB-WASM in your browser.`;
}

/** The link to one chart: its spec with today's global filters baked in, so it shows what is on screen. */
async function copyChartLink(w, view) {
  const url = `${location.origin}${location.pathname}${location.search}#/chart/${encodeChart(specWithGlobals(w.spec), w.title, view)}`;
  try { await navigator.clipboard.writeText(url); $("#status").textContent = "Chart link copied – it holds just this chart's spec; the data is fetched when it opens."; } catch { prompt("Copy this link", url); }
}

/** #/chart/<payload>: one chart on its own page, drawn from the spec in the address. */
async function chartPage(ctx, box, [payload]) {
  const c = decodeChart(payload || "");
  if (!c) throw new Error("This chart link is damaged or incomplete.");
  const { spec } = c, name = c.title || autoTitle(spec, S.catalog);
  const r = await runSpec(spec, false);
  const w = { id: "linked", title: name, spec };
  const own = chooseViz(spec, S.catalog);
  const force = c.view === "flat" ? null : c.view || (startsIn3d(w, own) && own !== "bar3d" ? "bar3d" : null);
  const body = el("div", { className: "card-body" });
  const tools = el("div", { className: "card-tools" });
  const mk = (text, title, fn) => { const b = el("button", { textContent: text, title, ariaLabel: title }); b.onclick = fn; tools.append(b); };
  const words = filterWords(spec, false);
  const sub = el("p", { textContent: `${r.rows.length} row${r.rows.length === 1 ? "" : "s"}${words.length ? " · " + words.join(" · ") : ""}` });
  mk("Copy link", "Copy a link to this chart", () => navigator.clipboard.writeText(location.href).then(() => ($("#status").textContent = "Chart link copied."), () => prompt("Copy this link", location.href)));
  mk("Image", "Download image", () => saveImage(w, body, false).catch((e) => ($("#status").textContent = `The image could not be made: ${e.message}`)));
  mk("CSV", "Download CSV", () => save(new Blob([toCsv(r.cols, r.rows)], { type: "text/csv" }), `${slug(name)}.csv`));
  mk("Edit", "Open in the dashboard builder", () => {
    const d = { id: "u" + Date.now(), name, widgets: [{ id: "w" + Date.now(), title: c.title, spec: structuredClone(spec), w: 12, ...(c.view === "flat" ? { flat: true } : {}) }] };
    S.dashboards.push(d); S.current = d.id; persist(); renderDashSelect(); renderFilters();
    history.pushState(null, "", location.pathname + location.search);
    leaving.splice(0).forEach((fn) => fn()); document.title = TITLE; showView("dash");
    renderDashboard().then(() => openBuilder(0));
  });
  box.append(el("article", { className: "card page-card" }, el("div", { className: "card-head" }, el("div", {}, el("h3", { textContent: name }), sub), tools), body),
    el("p", { className: "hint" }, "A shared chart: ", el("a", { href: "#", textContent: "see all dashboards", onclick: (e) => { e.preventDefault(); $("#v-dash").click(); } }), " · data from DGCA India air transport statistics."));
  ctx.later(() => renderWidget(body, { room: 0, spec, cols: r.cols, rows: r.rows, catalog: S.catalog, force, timeline: async ({ sort, limit, top, viz, ...sp }) => (await runSpec({ ...sp, dimensions: [...sp.dimensions, "period"] }, false)).rows }));
  return name;
}

async function openChartVideo(w) {
  const r = await runSpec(w.spec.top && w.spec.dimensions.some((d) => ["period", "fy", "quarter"].includes(d)) ? { ...w.spec, top: undefined } : w.spec);   // the video re-ranks "top N" at every step
  const filters = filterWords(w.spec);
  const title = w.title || autoTitle(w.spec, S.catalog);
  openModal("Chart video", await chartVideoPanel({ db: S.db, catalog: S.catalog, spec: w.spec, rows: r.rows, title, filters }));
}

function filterNote(spec) {
  const f = S.catalog.facts[spec.fact];
  const defaults = (f.default_filters || []).filter((d) => !(spec.filters || []).concat(globalFilterList(spec.fact)).some((x) => x.dim === d.dim));
  return defaults.length ? ` · ${defaults.map((d) => `${S.catalog.dimensions[d.dim].label.toLowerCase()}: ${d.values.join(", ").toLowerCase()}s only`).join(" · ")}` : "";
}

// ---------- widget builder
function openBuilder(idx = null, draft = null) {
  const d = dash();
  S.draftIdx = idx;
  const w = draft || (idx !== null ? structuredClone(d.widgets[idx]) : { id: "w" + Date.now(), title: "", spec: { fact: Object.keys(S.catalog.facts)[0], dimensions: [], measures: ["pax"], filters: [] }, w: 6 });
  S.draft = w;
  $("#builder-title").textContent = idx !== null ? "Edit widget" : "New widget";
  const fact = $("#b-fact");
  fact.replaceChildren(...Object.entries(S.catalog.facts).map(([id, f]) => el("option", { value: id, textContent: f.label })));
  fact.value = w.spec.fact;
  fact.onchange = () => { S.draft.spec = { fact: fact.value, dimensions: [], measures: [S.catalog.facts[fact.value].measures[0]], filters: [] }; syncBuilder(); };
  syncBuilder();
  const dlg = $("#builder");
  if (!dlg.open) dlg.showModal();
}

function fieldChip(kind, id, onclick) {
  const m = kind === "meas" ? S.catalog.measures[id] : S.catalog.dimensions[id];
  const c = el("span", { className: `chip ${kind}${kind === "meas" && !m.additive ? " nonadd" : ""}`, draggable: true, textContent: m.label, title: m.description || m.label, tabIndex: 0 });
  c.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/plain", JSON.stringify({ kind, id })));
  c.onclick = onclick;
  c.onkeydown = (e) => e.key === "Enter" && onclick();
  return c;
}
function shelfChip(kind, id, remove) {
  const c = fieldChip(kind, id, () => {});
  const x = el("button", { className: "x", textContent: "✕", ariaLabel: "Remove " + id });
  x.onclick = (e) => { e.stopPropagation(); remove(); };
  c.append(x);
  return c;
}

let previewTimer;
function syncBuilder() {
  const w = S.draft, spec = w.spec, f = S.catalog.facts[spec.fact];
  $("#b-fact-desc").textContent = f.description.replace(/\s+/g, " ").trim();
  const add = (key, id) => { if (!spec[key].includes(id)) spec[key] = key === "dimensions" ? [...spec[key], id].slice(-2) : [...spec[key], id]; syncBuilder(); };
  $("#b-dims").replaceChildren(...f.dimensions.map((id) => fieldChip("dim", id, () => add("dimensions", id))));
  $("#b-meas").replaceChildren(...f.measures.map((id) => fieldChip("meas", id, () => add("measures", id))));
  $("#s-dimensions").replaceChildren(...spec.dimensions.map((id) => shelfChip("dim", id, () => { spec.dimensions = spec.dimensions.filter((x) => x !== id); syncBuilder(); })));
  $("#s-measures").replaceChildren(...spec.measures.map((id) => shelfChip("meas", id, () => { spec.measures = spec.measures.filter((x) => x !== id); syncBuilder(); })));
  for (const [key, shelf] of [["dimensions", "dim"], ["measures", "meas"]]) {
    const slot = $(`#s-${key}`);
    slot.ondragover = (e) => { e.preventDefault(); slot.classList.add("over"); };
    slot.ondragleave = () => slot.classList.remove("over");
    slot.ondrop = (e) => {
      e.preventDefault(); slot.classList.remove("over");
      try { const o = JSON.parse(e.dataTransfer.getData("text/plain")); if (o.kind === shelf) add(key, o.id); } catch { /* ignore */ }
    };
  }
  // filters
  const fbox = $("#s-filters");
  fbox.replaceChildren(...(spec.filters || []).map((flt, i) => {
    const dimSel = el("select", {}, ...f.dimensions.filter((d) => S.catalog.dimensions[d].kind === "category").map((d) => el("option", { value: d, textContent: S.catalog.dimensions[d].label, selected: d === flt.dim })));
    const opSel = el("select", {}, el("option", { value: "in", textContent: "is any of", selected: flt.op === "in" }), el("option", { value: "not_in", textContent: "is not", selected: flt.op === "not_in" }));
    const valBtn = el("button", { textContent: flt.values?.length ? `${flt.values.length} selected: ${flt.values.slice(0, 2).join(", ")}${flt.values.length > 2 ? "…" : ""}` : "choose values…" });
    dimSel.onchange = () => { flt.dim = dimSel.value; flt.values = []; syncBuilder(); };
    opSel.onchange = () => { flt.op = opSel.value; schedulePreview(); };
    valBtn.onclick = () => valuePicker(valBtn, S.catalog.dimensions[flt.dim].values, flt.values || [], (v) => { flt.values = v; valBtn.textContent = v.length ? `${v.length} selected` : "choose values…"; schedulePreview(); }, "values");
    const rm = el("button", { className: "ghost", textContent: "✕", ariaLabel: "Remove filter" });
    rm.onclick = () => { spec.filters.splice(i, 1); syncBuilder(); };
    return el("div", { className: "frow" }, dimSel, opSel, valBtn, rm);
  }));
  $("#b-addfilter").onclick = () => { const d = f.dimensions.find((x) => S.catalog.dimensions[x].kind === "category" && x !== "airline_type") || f.dimensions[0]; (spec.filters ||= []).push({ dim: d, op: "in", values: [] }); syncBuilder(); };
  // options
  for (const [viz, name, ok, needs] of [["multiples", "Small multiples", canSplit(spec, S.catalog), "two dimensions, one over time"], ["bar3d", "3D blocks", canBlocks(spec), "two dimensions"],
    ["quadrant", "Quadrant", canQuadrant(spec), "one or two dimensions, two or three measures"], ["treemap", "Treemap", canTreemap(spec), "one dimension"], ["surface3d", "3D surface", canSurface(spec), "Month + Fiscal year"], ["map3d", "3D route map", canMap(spec), "Route, or Origin + Destination"]]) {
    const opt = $(`#b-viz option[value=${viz}]`);
    opt.disabled = !ok;
    opt.textContent = ok ? name : `${name} (needs ${needs})`;
    if (!ok && spec.viz === viz) delete spec.viz;
  }
  const in3d = startsIn3d(w, chooseViz(spec, S.catalog));
  $("#b-viz").value = in3d && spec.viz && spec.viz !== "auto" ? "bar3d" : spec.viz || "auto";   // what the dashboard shows
  $("#b-viz").onchange = (e) => { spec.viz = e.target.value; w.flat = !["auto", "bar3d"].includes(spec.viz); schedulePreview(); };
  const topDim = $("#b-topdim"), topMeas = $("#b-topmeas"), topN = $("#b-topn");
  topDim.replaceChildren(...spec.dimensions.map((d) => el("option", { value: d, textContent: S.catalog.dimensions[d].label })));
  topMeas.replaceChildren(...f.measures.map((m) => el("option", { value: m, textContent: S.catalog.measures[m].label })));
  topN.value = spec.top?.n ?? "";
  if (spec.top) { topDim.value = spec.top.dim; topMeas.value = spec.top.measure; }
  else topMeas.value = spec.measures[0] || f.measures[0];
  const setTop = () => { const n = parseInt(topN.value, 10); if (n > 0 && topDim.value) spec.top = { dim: topDim.value, measure: topMeas.value, n }; else delete spec.top; schedulePreview(); };
  topN.oninput = topDim.onchange = topMeas.onchange = setTop;
  const sb = $("#b-sortby");
  sb.replaceChildren(el("option", { value: "", textContent: "(default order)" }), ...[...spec.measures, ...spec.dimensions].map((id) => el("option", { value: id, textContent: label(S.catalog, id) })));
  sb.value = spec.sort?.by ?? "";
  $("#b-sortdir").value = spec.sort?.dir ?? "desc";
  const setSort = () => { if (sb.value) spec.sort = { by: sb.value, dir: $("#b-sortdir").value }; else delete spec.sort; schedulePreview(); };
  sb.onchange = $("#b-sortdir").onchange = setSort;
  const lim = $("#b-limit");
  lim.value = spec.limit ?? "";
  lim.oninput = () => { const n = parseInt(lim.value, 10); if (n > 0) spec.limit = n; else delete spec.limit; schedulePreview(); };
  const title = $("#b-title");
  title.value = w.title || "";
  title.placeholder = autoTitle(spec, S.catalog);
  title.oninput = () => { w.title = title.value; };
  schedulePreview();
}

function schedulePreview() { clearTimeout(previewTimer); previewTimer = setTimeout(previewNow, 120); }
async function previewNow() {
  const spec = S.draft.spec, err = $("#b-error");
  err.hidden = true;
  $("#b-title").placeholder = autoTitle(spec, S.catalog);
  try {
    const clean = { ...spec, filters: (spec.filters || []).filter((x) => x.values?.length) };
    const r = await runSpec(clean);
    $("#b-sql").textContent = r.sql;
    renderWidget($("#b-preview"), { spec: clean, cols: r.cols, rows: r.rows, catalog: S.catalog, onPick: null, force: startsIn3d(S.draft, chooseViz(clean, S.catalog)) ? "bar3d" : null });
  } catch (e) {
    err.hidden = false;
    err.textContent = e instanceof SpecError ? e.message : "Query failed: " + e.message;
    $("#b-preview").replaceChildren();
    $("#b-sql").textContent = "";
  }
}

function saveDraft() {
  const w = S.draft;
  w.spec.filters = (w.spec.filters || []).filter((x) => x.values?.length);
  try { compileSpec(S.catalog, w.spec); } catch (e) { $("#b-error").hidden = false; $("#b-error").textContent = e.message; return; }
  S.view.delete(w.id);                                                    // show it the way it was just saved
  const d = editable();
  if (S.draftIdx !== null && dash() === d && d.widgets[S.draftIdx]?.id === w.id) d.widgets[S.draftIdx] = w;
  else if (S.draftIdx !== null) { const i = d.widgets.findIndex((x) => x.id === w.id); if (i >= 0) d.widgets[i] = w; else d.widgets.push(w); }
  else d.widgets.push(w);
  persist();
  $("#builder").close();
  renderDashboard();
}

// ---------- modal helpers
function openModal(title, body) {
  $("#modal-title").textContent = title;
  $("#modal-body").replaceChildren(body);
  const m = $("#modal");
  if (!m.open) m.showModal();
}

// ---------- theme picker
function openSkins() {
  const grid = el("div", { className: "skins" });
  const paint = () => grid.replaceChildren(...Skins.THEMES.map((t) => {
    const b = el("button", { className: "skin-card" },
      el("div", { className: "skin-sw" }, ...t.swatch.map((c) => Object.assign(el("i"), { style: `background:${c}` }))),
      el("b", { textContent: t.name }), el("span", { textContent: t.blurb }));
    b.ariaPressed = String(t.id === Skins.current());
    b.onclick = async () => { await Skins.apply(t.id); paint(); };
    return b;
  }));
  paint();
  openModal("Choose a theme", el("div", {}, grid, el("p", { className: "hint", textContent: "The theme is remembered on this device. Open any page with ?skin=board to try one without saving it." })));
}

// ---------- SQL console (advanced)
const FORBIDDEN = /\b(attach|copy|install|load|pragma|create|drop|insert|update|delete|alter|export|import|call|set|read_\w+|parquet_scan|glob|http\w*)\b/i;
function openSql() {
  const ta = el("textarea", { rows: 7, spellcheck: false, value: "SELECT dim_period.fy AS fy, SUM(f.pax) AS pax\nFROM fact_airline_monthly f\nJOIN dim_period ON f.period_key = dim_period.period_key\nGROUP BY 1 ORDER BY 1" });
  ta.style.cssText = "width:100%;font-family:ui-monospace,monospace;font-size:12px";
  const out = el("div");
  const run = el("button", { className: "primary", textContent: "Run (read-only)" });
  run.onclick = async () => {
    const q = ta.value.trim().replace(/;+\s*$/, "");
    out.replaceChildren();
    if (!/^(select|with)\b/i.test(q) || q.includes(";") || FORBIDDEN.test(q)) { out.append(el("div", { className: "error", textContent: "Only a single SELECT over the published tables is allowed here." })); return; }
    try { const r = await S.db.query(q); out.append(tableFrom(r.cols, r.rows.slice(0, 200))); } catch (e) { out.append(el("div", { className: "error", textContent: e.message })); }
  };
  openModal("Advanced: SQL console", el("div", {}, el("p", { className: "hint", textContent: "Tables: " + Object.entries(S.catalog.tables).map(([t, c]) => `${t}(${c.join(", ")})`).join(" · ") }), ta, el("div", { className: "frow" }, run), out));
}
function tableFrom(cols, rows) {
  const t = el("table", { className: "t" }, el("thead", {}, el("tr", {}, ...cols.map((c) => el("th", { textContent: c })))));
  t.append(el("tbody", {}, ...rows.map((r) => el("tr", {}, ...cols.map((c) => el("td", { textContent: r[c] instanceof Date ? r[c].toISOString().slice(0, 10) : String(r[c] ?? "–") }))))));
  return el("div", { className: "tbl-wrap" }, t);
}

// ---------- pages outside the dashboards
const PAGES = { chart: chartPage, look: lookPage, new: changesPage, news: newsPage, stories: storiesPage, compare: comparePage, quiz: quizPage };
let facts = null, leaving = [];
const onlyDash = ["dash-select", "btn-new", "btn-ai", "btn-share"];

function showView(v) {                                                    // "dash", "cat" or a page name
  $("#view-catalog").hidden = v !== "cat";
  $("#view-dash").hidden = $("#filters").hidden = v !== "dash";
  if (v !== "dash" && S.full) { S.full = null; markFull(); }
  $("#view-page").hidden = v === "cat" || v === "dash";
  for (const id of onlyDash) $("#" + id).hidden = v !== "dash";
  for (const b of document.querySelectorAll(".views button")) { const on = b.id === `v-${v}`; b.classList.toggle("on", on); on ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"); if (on) b.scrollIntoView({ block: "nearest", inline: "nearest" }); }
  S.shown = v;
  if (v === "dash" || v === "cat") trackView(v, TITLE);                   // pages are counted once drawn, when their title is known
}

/** Draw the page named in the address (#/look/city/Pune). Unknown pages go to the dashboards. */
async function showPage(keepScroll = false) {
  const [name, ...args] = parsePath(location.hash) || [];
  leaving.splice(0).forEach((fn) => fn());
  hideTip();
  const gen = (S.gen = (S.gen || 0) + 1);                                 // also stops a dashboard that is still drawing
  if (name !== "chart") { await S.ready; if (gen !== S.gen) return; }       // a chart link opens before the other tables are attached
  if (!PAGES[name]) { showView("dash"); document.title = TITLE; return renderDashboard(); }
  showView(name);
  const host = $("#view-page"), box = el("div", { className: `page page-${name}` }), queue = [];
  const flush = () => queue.splice(0).forEach((fn) => fn());
  const ctx = {
    db: S.db, catalog: S.catalog, facts: () => (facts ||= loadFacts(S.db).catch((e) => { facts = null; throw e; })), query: async (sql) => (await S.db.query(sql)).rows,
    go: (hash) => { if (location.hash === hash) showPage(); else location.hash = hash; }, reload: () => showPage(),
    later: (fn) => queue.push(fn), flush, cleanup: (fn) => leaving.push(fn),   // charts are drawn once the page is in the document and has a width
  };
  if (!host.firstChild || !keepScroll) host.replaceChildren(el("p", { className: "status", textContent: "Working it out…" }));
  try {
    const title = await PAGES[name](ctx, box, args);
    if (gen !== S.gen) return;
    host.replaceChildren(box);
    document.title = `${title} · India aviation`;
    trackView(name, name === "chart" ? "Shared chart · India aviation" : document.title);   // a chart title can be the visitor's own words
    flush();
    if (!keepScroll) scrollTo(0, 0);
  } catch (e) {
    if (gen !== S.gen) return;
    console.warn(e);
    host.replaceChildren(el("div", { className: "error", textContent: `This page could not be drawn: ${e.message}` }));
  }
}
const TITLE = document.title;
const redraw = () => (S.shown === "dash" || !S.shown ? renderDashboard() : S.shown !== "cat" ? showPage(true) : null);

// ---------- views + extracted-table viewer
function wireViews() {
  new ResizeObserver(([e]) => document.documentElement.style.setProperty("--bar", `${e.target.offsetHeight}px`)).observe($(".topbar"));   // what sticks below the header
  const leavePage = () => { if (parsePath(location.hash)) history.pushState(null, "", location.pathname + location.search); leaving.splice(0).forEach((fn) => fn()); document.title = TITLE; };
  $("#v-dash").onclick = () => { leavePage(); showView("dash"); renderDashboard(); };
  $("#v-cat").onclick = () => { leavePage(); showView("cat"); };
  for (const b of document.querySelectorAll(".views [data-page]")) b.onclick = () => { const to = path(b.dataset.page); location.hash === to ? showPage() : (location.hash = to); };
  addEventListener("popstate", () => { if (parsePath(location.hash)) showPage(); else if (S.shown !== "dash") { leaving.splice(0).forEach((fn) => fn()); document.title = TITLE; showView("dash"); renderDashboard(); } });
}

async function openTable(meta) {
  const file = `tables/${meta.table_sha}.parquet`;
  await S.db.register(file);
  const cols = (await S.db.query(`DESCRIBE SELECT * FROM parquet_scan('${file}')`)).rows.map((r) => r.column_name);
  const search = el("input", { type: "search", placeholder: "Filter rows…", ariaLabel: "Filter rows" });
  const info = el("p", { className: "hint" });
  const out = el("div");
  const csv = el("button", { textContent: "Download CSV" });
  let last = [];
  const run = async () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
    const hay = `lower(concat_ws(' ', ${cols.map((c) => `"${c.replaceAll('"', '""')}"`).join(", ")}))`;
    const where = words.length ? "WHERE " + words.map((w) => `${hay} LIKE '%${w.replaceAll("'", "''")}%'`).join(" AND ") : "";
    const r = await S.db.query(`SELECT * FROM parquet_scan('${file}') ${where} LIMIT 300`);
    last = r.rows;
    info.textContent = `${meta.n_rows} rows × ${meta.n_cols} columns · showing ${r.rows.length}${r.rows.length === 300 ? "+" : ""}`;
    out.replaceChildren(tableFrom(cols, r.rows));
  };
  let tm; search.oninput = () => { clearTimeout(tm); tm = setTimeout(run, 150); };
  csv.onclick = () => el("a", { href: URL.createObjectURL(new Blob([toCsv(cols, last)], { type: "text/csv" })), download: "table.csv" }).click();
  openModal(meta.title || "Extracted table", el("div", {}, el("p", { className: "hint", textContent: `Scraped from: ${meta.section_path} (portal route ${meta.route}). Values are kept exactly as published (text).` }), el("div", { className: "frow" }, search, csv), info, out));
  await run();
}

// ---------- sources
async function openSources() {
  const src = await (await fetch(`${S.base}/sources.json`)).json();
  const byFy = {};
  const group = (s) => /Fleet, Personnel/.test(s.entity || "") ? "fleet, staff and financial tables, by airline and year"
    : s.fy ? `airline statistics, fiscal-year tables (${s.fy})`
    : /international\/quaterly/i.test(s.s3_url) ? "international traffic, quarterly tables (airline, country, city pair)"
    : /city\s*pair/i.test(s.s3_url) ? "domestic city-pair traffic, monthly files" : "airline statistics, operator monthly series (calendar year)";
  for (const s of src) { const k = group(s); byFy[k] = (byFy[k] || 0) + 1; }
  const t = tableFrom(["dataset", "source_files_parsed"], Object.entries(byFy).sort().map(([k, n]) => ({ dataset: k, source_files_parsed: n })));
  const sample = src.filter((_, i) => i % Math.max(1, Math.floor(src.length / 8)) === 0).slice(0, 8).map((s) => el("li", {}, el("a", { href: s.s3_url, target: "_blank", rel: "noopener", textContent: s.table_id ? `${s.fy} · ${s.entity} · table ${s.table_id}` : (s.title || s.s3_url) })));
  openModal("Data sources & coverage", el("div", {},
    el("p", { textContent: `Sources: DGCA India – Air Transport Statistics: monthly traffic and operating statistics by airline (ICAO ATR Form A), monthly domestic city-pair traffic, quarterly international traffic by airline, country and city pair, and yearly fleet, personnel and financial statistics by airline. ${src.length} Excel files parsed; every fact row keeps a source_sha pointing at its file. Built ${S.meta.built}.` }),
    coveragePanel(), t, dataQuality(), el("h4", { textContent: "Sample source files" }), el("ul", {}, ...sample),
    el("p", { className: "hint", textContent: "Two series are merged: fiscal-year tables (FY2014-15 to FY2018-19, final) and calendar-year monthly statistics by operator (2016 onward, provisional); where they overlap the final figures win and disagreements are logged. Years before FY2014-15, non-scheduled operations and PDF-only tables are in the catalog but not yet in the dashboards." }),
    el("p", { className: "hint", textContent: "If you accept analytics cookies, Google Analytics counts which pages are opened, never the dashboards you build or the questions you ask. Change your choice any time from the ⋯ menu." })));
}

function coveragePanel() {
  const cov = S.catalog.coverage;
  const box = el("div", { id: "coverage" });
  if (!cov) return box;
  box.append(el("h4", { textContent: "Data status: what is scraped and how recent" }));
  box.append(tableFrom(["dataset", "granularity", "rows", "first", "latest"], cov.datasets.map((d) => ({
    dataset: d.label, granularity: d.granularity, rows: d.rows.toLocaleString(), first: d.first,
    latest: d.latest + (d.latest_provisional ? " (provisional)" : ""),
  }))));
  const p = cov.portal || {};
  box.append(el("p", { className: "hint", textContent: `Last crawl of the DGCA portal: ${(cov.last_crawled || "unknown").slice(0, 10)}. ${cov.source_files_parsed} statistics files parsed; newest source file modified ${cov.newest_source_modified || "unknown"}. The portal catalog lists ${(p.files || 0).toLocaleString()} files, ${(p.files_not_in_dashboards || 0).toLocaleString()} of them (other sections, older years, PDFs) catalogued but not yet in the dashboards.` }));
  return box;
}

function dataQuality() {
  const box = el("div", { id: "dq" });
  box.append(el("h4", { textContent: "Data quality" }));
  for (const c of S.catalog.checks || []) {
    const unit = c.unit || "months";
    const tol = c.tolerance >= 0.01 ? `${(c.tolerance * 100).toFixed(0)}%` : `${(c.tolerance * 100).toFixed(1)}%`;
    box.append(el("p", {}, el("b", { textContent: c.description + ": " }), document.createTextNode(`${c.within_tolerance} of ${c.months_compared} ${unit} agree within ${tol} (median ratio ${c.median_ratio}); ${c.deviations.length} deviate, ${c.unexplained} unexplained.`)));
    const notes = [...new Set(c.deviations.filter((d) => d.explained).map((d) => d.note))];
    box.append(...notes.map((n) => el("p", { className: "hint", textContent: "Known issue: " + n })));
  }
  const gaps = (S.catalog.known_issues || []).filter((k) => !k.explains);
  box.append(el("ul", {}, ...gaps.map((k) => el("li", { className: "hint", textContent: k.note }))));
  return box;
}

// ---------- AI panel
async function openAI() {
  const chrome = await AI.chromeStatus();
  const gpu = AI.webgpuStatus();
  const en = AI.enabled();
  const body = el("div");
  const out = el("div", { id: "ai-out" });
  const input = el("input", { type: "text", id: "ai-q", placeholder: "e.g. Top 5 airlines by passengers in 2018-19, by month", ariaLabel: "Your question" });
  const ask = el("button", { className: "primary", textContent: "Ask", id: "ai-ask" });
  const backendSel = el("select", { id: "ai-backend", ariaLabel: "AI backend" }, el("option", { value: "chrome", textContent: "Chrome built-in AI" }), el("option", { value: "webllm", textContent: "WebLLM (WebGPU)" }));
  backendSel.value = en.webllm && !en.chrome ? "webllm" : "chrome";
  const badge = (txt, ok) => el("span", { className: `badge ${ok ? "ok" : "no"}`, textContent: txt });

  const chromeMsg = { available: "Ready – the model is on this device.", downloadable: "Supported – the model is not downloaded yet.", downloading: "Model is downloading…", unavailable: "Not available on this device/profile.", unsupported: "Not supported by this browser (or flag is off)." }[chrome.state] || chrome.state;
  const chromeBtn = el("button", { textContent: chrome.state === "available" ? "Enable" : "Download & enable", id: "ai-chrome-enable" });
  const cprog = el("div", { className: "progress", hidden: true }, el("i"));
  chromeBtn.onclick = async () => {
    cprog.hidden = false;
    try { await AI.enableChrome((p) => (cprog.firstChild.style.width = Math.round(p * 100) + "%")); chromeBtn.textContent = "Enabled ✓"; backendSel.value = "chrome"; }
    catch (e) { out.replaceChildren(el("div", { className: "error", textContent: "Could not start Chrome AI: " + e.message })); }
  };
  chromeBtn.disabled = ["unsupported", "unavailable"].includes(chrome.state) || en.chrome;
  if (en.chrome) chromeBtn.textContent = "Enabled ✓";

  const t1 = el("div", { className: "ai-tier", id: "tier-chrome" }, el("h4", {}, document.createTextNode("1 · Chrome built-in AI (Gemini Nano)"), badge(chrome.state, chrome.state === "available")),
    el("p", { textContent: chromeMsg }), chromeBtn, cprog,
    el("details", { open: ["unsupported", "unavailable"].includes(chrome.state) }, el("summary", { textContent: "How to turn it on" }),
      el("ol", { className: "steps" },
        ...["Use desktop Chrome (recent stable). Check chrome://version – the Prompt API needs a current release.",
          "Open chrome://flags/#prompt-api-for-gemini-nano and set it to Enabled. If it is listed, also enable chrome://flags/#optimization-guide-on-device-model (Enabled BypassPerfRequirement).",
          "Relaunch Chrome, reopen this page and click “Download & enable” – the one-time model download is a few GB, so keep ~22 GB of disk free.",
          "Watch status at chrome://on-device-internals. When this panel says “available”, ask a question.",
          "Flag names change between Chrome versions – if you cannot find them see developer.chrome.com/docs/ai/prompt-api."].map((t) => el("li", { textContent: t })))));

  const modelSel = el("select", { id: "ai-model" }, ...AI.WEBLLM_MODELS.map((m) => el("option", { value: m.id, textContent: m.label })));
  const wbtn = el("button", { textContent: en.webllm ? "Enabled ✓" : "Download & enable", id: "ai-webllm-enable", disabled: gpu.state === "unsupported" || en.webllm });
  const wprog = el("div", { className: "progress", hidden: true }, el("i"));
  const wtxt = el("p", { className: "hint" });
  wbtn.onclick = async () => {
    wprog.hidden = false;
    try { await AI.enableWebLLM(modelSel.value, (p, t) => { wprog.firstChild.style.width = Math.round(p * 100) + "%"; wtxt.textContent = t || ""; }); wbtn.textContent = "Enabled ✓"; backendSel.value = "webllm"; }
    catch (e) { out.replaceChildren(el("div", { className: "error", textContent: "Could not start WebLLM: " + e.message })); }
  };
  const t2 = el("div", { className: "ai-tier", id: "tier-webllm" }, el("h4", {}, document.createTextNode("2 · WebLLM (runs on your GPU via WebGPU)"), badge(gpu.state === "unsupported" ? "no WebGPU" : "WebGPU present", gpu.state !== "unsupported")),
    el("p", { textContent: gpu.state === "unsupported" ? "This browser has no WebGPU. Use a recent desktop Chrome/Edge, or enable chrome://flags/#enable-unsafe-webgpu." : "Opt-in. The model downloads once (size shown below) and is cached by the browser; nothing is sent to any server." }),
    el("div", { className: "frow" }, modelSel, wbtn), wprog, wtxt);

  const t3 = el("p", { className: "hint", textContent: "No local model? The builder and starter dashboards work fully without AI – use “+ Add widget”." });

  const go = async () => {
    const q = input.value.trim();
    if (!q) return;
    out.replaceChildren(el("p", { className: "hint", textContent: "Thinking locally…" }));
    try {
      if (!window.__DGCA_AI_MOCK && !AI.enabled()[backendSel.value]) throw new Error("Enable that backend first (see steps above).");
      const { spec, attempts } = await AI.generateSpec(backendSel.value, q, S.catalog);
      out.replaceChildren(el("p", { textContent: `Chart spec ready (${attempts} attempt${attempts > 1 ? "s" : ""}). Opening it in the builder so you can adjust it.` }), el("pre", { textContent: JSON.stringify(spec, null, 2) }));
      $("#modal").close();
      openBuilder(null, { id: "w" + Date.now(), title: q, spec, w: 6 });
    } catch (e) { out.replaceChildren(el("div", { className: "error", textContent: e.message })); }
  };
  ask.onclick = go;
  input.onkeydown = (e) => e.key === "Enter" && go();
  body.append(el("p", { textContent: "Ask in plain English. A small on-device model turns your question into a chart spec over the semantic model; you review and edit it – it never writes free-form SQL, and nothing leaves your browser." }),
    el("div", { className: "ai-box" }, input, backendSel, ask), out, t1, t2, t3);
  openModal("Ask AI", body);
}

// ---------- chrome (menu, theme, share, import/export)
function wireChrome() {
  $("#btn-new").onclick = () => openBuilder(null);
  const full = (on) => { $("#modal").classList.toggle("full", on); $("#modal-full").ariaPressed = String(on); };
  $("#modal-full").onclick = () => full(!$("#modal").classList.contains("full"));
  $("#modal").addEventListener("close", () => full(false));
  $("#b-cancel").onclick = () => $("#builder").close();
  $("#b-save").onclick = saveDraft;
  $("#btn-ai").onclick = openAI;
  $("#btn-skin").onclick = openSkins;
  addEventListener("skinchange", () => redraw());
  Skins.apply(Skins.current(), { remember: false });
  $("#btn-theme").onclick = () => {
    const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next; setTheme(next); redraw();
  };
  $("#btn-share").onclick = async () => {
    const url = `${location.origin}${location.pathname}#d=${encodeShare(dash(), S.filters)}`;
    try { await navigator.clipboard.writeText(url); $("#status").textContent = "Link copied – it contains the whole dashboard, no server involved."; } catch { prompt("Copy this link", url); }
    history.replaceState(null, "", url.slice(location.origin.length));
  };
  const menu = $("#menu");
  $("#btn-menu").onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; };
  document.addEventListener("click", () => { menu.hidden = true; closeMenus(); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
    const open = document.querySelector(".card-menu:not([hidden])");
    if (open) { closeMenus(); open.previousSibling.focus(); }
    else if (S.full) document.querySelector(".card.full button[title='Exit full screen']").click();
  });
  menu.onclick = async (e) => {
    const act = e.target.dataset?.act;
    menu.hidden = true;
    if (act === "save") { const name = prompt("Dashboard name", dash().name + " (copy)"); if (name) { const c = { id: "u" + Date.now(), name, widgets: structuredClone(dash().widgets) }; S.dashboards.push(c); S.current = c.id; persist(); renderDashSelect(); renderDashboard(); } }
    if (act === "export") { const a = el("a", { href: URL.createObjectURL(new Blob([JSON.stringify({ name: dash().name, widgets: dash().widgets, filters: S.filters }, null, 2)], { type: "application/json" })), download: dash().name.replace(/\W+/g, "_") + ".json" }); a.click(); }
    if (act === "import") $("#file-in").click();
    if (act === "delete") { const d = dash(); if (d.starter) { alert("Starter dashboards are templates and cannot be deleted. Edit one to make your own copy."); return; } if (confirm(`Delete “${d.name}”?`)) { S.dashboards = S.dashboards.filter((x) => x !== d); S.current = S.dashboards[0].id; persist(); renderDashSelect(); renderDashboard(); } }
    if (act === "sql") openSql();
    if (act === "sources") openSources();
    if (act === "cookies") openConsent();
  };
  $("#file-in").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const o = JSON.parse(await f.text()); const c = { id: "u" + Date.now(), name: o.name || "Imported", widgets: o.widgets }; for (const w of c.widgets) compileSpec(S.catalog, w.spec); S.dashboards.push(c); S.current = c.id; if (o.filters) S.filters = o.filters; persist(); renderDashSelect(); renderFilters(); renderDashboard(); }
    catch (err) { alert("Could not import: " + err.message); }
    e.target.value = "";
  };
  let rt, width = innerWidth;
  addEventListener("resize", () => {                                      // phones "resize" whenever the address bar slides away: only a new width matters there
    if (S.shown !== "dash" && innerWidth === width) return;
    clearTimeout(rt);
    rt = setTimeout(() => { width = innerWidth; if (S.db && !["stories", "quiz"].includes(S.shown)) redraw(); }, 250);   // those two resize themselves
  });
}

boot().catch((e) => { window.splash?.fail(e.message); $("#data-meta").textContent = "Failed to start: " + e.message; $("#status").textContent = String(e.stack || e); console.error(e); });
