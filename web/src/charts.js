// Renders a widget (chart spec + result rows) as KPI tiles, line/bar/heatmap charts, small multiples, 3D blocks, a 3D route map or a table.
import { Plot } from "./libs.js";
import { fmt, fmtFull, monthLabel, toDate } from "./format.js";
import { canMap, renderMap } from "./map3d.js";
import { canBlocks, canSurface, renderBlocks } from "./blocks3d.js";
import { canQuadrant, renderQuadrant } from "./quadrant.js";
import { canTreemap, renderTreemap } from "./treemap.js";
import { innerWidthOf } from "./camera3d.js";
import { monthsBetween } from "./race.js";

const MAX_SERIES = 8;
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const palette = () => Array.from({ length: MAX_SERIES }, (_, i) => css(`--series-${i + 1}`));
const tipEl = () => document.getElementById("tip");

export function showTip(html, x, y) {
  const t = tipEl();
  t.replaceChildren(html);
  t.hidden = false;
  const r = t.getBoundingClientRect();
  t.style.left = Math.min(x + 14, innerWidth - r.width - 8) + "px";
  t.style.top = Math.min(y + 14, innerHeight - r.height - 8) + "px";
}
export const hideTip = () => (tipEl().hidden = true);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function label(catalog, id) {
  return (catalog.dimensions[id] || catalog.measures[id] || {}).label || id;
}

export function chooseViz(spec, catalog) {
  const dims = spec.dimensions || [];
  if (!dims.length) return "kpi";
  const fits = { map3d: canMap, bar3d: canBlocks, surface3d: canSurface, quadrant: canQuadrant, treemap: canTreemap, multiples: (s) => canSplit(s, catalog) }[spec.viz];
  const v = spec.viz && spec.viz !== "auto" && (!fits || fits(spec)) ? spec.viz : null;
  if (v === "table") return "table";
  if (v === "heatmap") return dims.length >= 2 ? "heatmap" : "bar";
  if (v) return v;
  return catalog.dimensions[dims[0]].ordered ? "line" : "bar";
}

export function autoTitle(spec, catalog) {
  const ms = (spec.measures || []).map((m) => label(catalog, m)).join(", ");
  const ds = (spec.dimensions || []).map((d) => label(catalog, d)).join(" × ");
  const top = spec.top ? `Top ${spec.top.n} ${label(catalog, spec.top.dim).toLowerCase()}s – ` : "";
  return top + (ms || "Rows") + (ds ? ` by ${ds.toLowerCase()}` : "");
}

/** Normalise raw rows: dates -> Date, add x/series keys. */
function prep(rows, spec, catalog) {
  const [d0, d1] = spec.dimensions || [];
  return rows.map((r) => {
    const o = { ...r };
    for (const d of spec.dimensions || []) if (catalog.dimensions[d].kind === "time") o[d] = toDate(r[d]);
    o.__x = d0 ? o[d0] : null;
    o.__s = d1 ? String(o[d1]) : null;
    return o;
  });
}

/** Time series: a month with no row (e.g. no scheduled international flights 2020-22) must break the line, not be interpolated. */
function withGaps(data, spec, catalog) {
  const [d0, d1] = spec.dimensions;
  if (catalog.dimensions[d0].kind !== "time") return data;
  const months = [...new Set(data.map((r) => +r.__x))].sort((a, b) => a - b);
  const all = [];
  const bySeries = new Map();
  for (const r of data) { const k = r.__s ?? ""; if (!bySeries.has(k)) bySeries.set(k, new Map()); bySeries.get(k).set(+r.__x, r); }
  for (const [k, m] of bySeries) {
    const first = Math.min(...m.keys()), last = Math.max(...m.keys());
    for (const t of months) {
      if (t < first || t > last) continue;
      if (m.has(t)) all.push(m.get(t));
      else all.push({ __x: new Date(t), __s: k === "" ? null : k, ...(d1 ? { [d1]: k } : {}), ...Object.fromEntries(spec.measures.map((x) => [x, null])) , [d0]: new Date(t), __gap: true });
    }
  }
  return all;
}

function seriesOrder(data, m) {
  const tot = new Map();
  for (const r of data) tot.set(r.__s, (tot.get(r.__s) || 0) + (r[m] || 0));
  return [...tot.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

function legend(names, colors, hidden) {
  const lg = el("div", "legend");
  names.forEach((n, i) => {
    const s = el("span");
    const sw = el("i");
    sw.style.background = colors[i];
    s.append(sw, document.createTextNode(n));
    lg.append(s);
  });
  if (hidden > 0) lg.append(el("span", "more", `+${hidden} more not shown – use Top N or filters`));
  return lg;
}

function tableView(cols, rows, catalog) {
  const wrap = el("div", "tbl-wrap");
  const t = el("table", "t");
  const head = el("tr");
  cols.forEach((c, i) => {
    const th = el("th", catalog.dimensions[c] ? "l" : "", label(catalog, c));
    head.append(th);
  });
  const thead = el("thead");
  thead.append(head);
  t.append(thead);
  const tb = el("tbody");
  for (const r of rows.slice(0, 500)) {
    const tr = el("tr");
    cols.forEach((c) => {
      const isDim = !!catalog.dimensions[c];
      let v = r[c];
      if (isDim && catalog.dimensions[c].kind === "time") v = monthLabel(v);
      else if (!isDim) v = fmtFull(v);
      tr.append(el("td", isDim ? "l" : "", v === null ? "–" : String(v)));
    });
    tb.append(tr);
  }
  t.append(tb);
  wrap.append(t);
  if (rows.length > 500) wrap.append(el("p", "hint", `Showing first 500 of ${rows.length} rows – download CSV for all.`));
  return wrap;
}

function kpis(rows, spec, catalog) {
  const box = el("div", "kpis");
  const r = rows[0] || {};
  for (const m of spec.measures) {
    const k = el("div", "kpi");
    k.append(el("div", "v", fmt(r[m], catalog.measures[m].format)), el("div", "l", `${label(catalog, m)}${catalog.measures[m].unit && catalog.measures[m].unit !== "%" ? "" : ""}`));
    k.title = fmtFull(r[m]) + " " + (catalog.measures[m].unit || "");
    box.append(k);
  }
  return box;
}

function axisTick(m, catalog) {
  const f = catalog.measures[m].format;
  return (v) => fmt(v, f === "number" ? "number" : f);
}

/** One chart for one measure. */
function oneChart({ data, spec, catalog, measure, kind, width, onPick, colors, order, panel, tall }) {
  const [d0, d1] = spec.dimensions;
  const M = catalog.measures[measure];
  const timeX = catalog.dimensions[d0].kind === "time";
  const text = css("--text-2"), grid = css("--grid");
  const namesWidth = () => {                                             // room for the longest name, but never half the chart
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.font = "11px system-ui, sans-serif";
    return Math.min(width * 0.45, Math.max(80, ...data.map((r) => ctx.measureText(String(r.__x)).width + 16)));
  };
  const rowsHeight = (key, least, extra) => { const n = new Set(data.map((r) => r[key])).size; return Math.max(least, 26 * n + extra, Math.min(tall || 0, 56 * n + extra)); };   // full screen: thicker rows, within reason
  const base = { width, height: kind === "hbar" ? rowsHeight("__x", 180, 40) : tall ? Math.max(200, tall) : 250, marginLeft: kind === "hbar" ? namesWidth() : 52, marginBottom: 34,
    style: { background: "transparent", color: text, fontSize: "11px", overflow: "visible" } };
  const y = { label: null, grid: true, tickFormat: axisTick(measure, catalog), nice: true };
  const nX = new Set(data.map((r) => r.__x)).size;
  const crowded = !timeX && nX * 62 > width;                              // categorical labels that would collide
  const xT = { label: null, ...(timeX ? { tickFormat: (d) => monthLabel(d), ticks: width < 480 ? 4 : 8 } : { tickRotate: crowded ? -40 : 0 }) };
  if (crowded) base.marginBottom = 58;
  const known = !timeX && catalog.dimensions[d0].ordered && catalog.dimensions[d0].values;
  if (known) { const have = new Set(data.map((r) => r.__x)); xT.domain = known.filter((v) => have.has(v)); }   // months run April to March, not A to Z
  if (panel) {                                                           // a small multiple: little room, and a scale shared with its neighbours
    const xs = data.map((r) => r.__x);
    Object.assign(base, { height: 120, marginLeft: 44, marginRight: timeX ? 14 : 42, marginTop: 8, marginBottom: 22 });
    Object.assign(y, { ticks: 3 }, panel.domain ? { domain: panel.domain } : {});
    Object.assign(xT, { tickRotate: 0, ticks: timeX ? 3 : [...new Set([xs[0], xs[Math.floor((xs.length - 1) / 2)], xs.at(-1)])] });
  }
  let marks, svg;
  const colorDomain = d1 ? order : null;
  const fillScale = d1 ? { color: { domain: order, range: colors.slice(0, order.length) } } : {};
  const solid = colors[0];
  const noHidden = d1 ? data.filter((r) => order.includes(r.__s)) : data;

  if (kind === "line") {
    marks = [
      ...(M.additive ? [Plot.ruleY([0], { stroke: grid })] : []),  // ratios keep their natural range
      Plot.line(noHidden, { x: "__x", y: measure, stroke: d1 ? "__s" : solid, strokeWidth: 2, curve: "monotone-x", marker: noHidden.length < 40 ? "dot" : null }),
    ];
    svg = Plot.plot({ ...base, ...fillScale, x: timeX ? { ...xT, type: "utc" } : { ...xT, type: "point" }, y, marks });
  } else if (kind === "bar") {
    marks = [Plot.ruleY([0], { stroke: grid }), Plot.barY(noHidden, { x: "__x", y: measure, fill: d1 ? "__s" : solid, rx2: 3, inset: 1 })];
    if (d1 && !M.additive) marks = [Plot.ruleY([0], { stroke: grid }), Plot.barY(noHidden, { fx: "__x", x: "__s", y: measure, fill: "__s", rx2: 3 })];
    svg = Plot.plot({ ...base, ...fillScale, x: d1 && !M.additive ? { axis: null } : { ...xT, type: "band", padding: 0.25 }, fx: d1 && !M.additive ? { label: null } : undefined, y, marks });
  } else if (kind === "hbar") {
    const sorted = [...noHidden].sort((a, b) => (b[measure] || 0) - (a[measure] || 0));
    marks = [Plot.ruleX([0], { stroke: grid }), Plot.barX(sorted, { y: "__x", x: measure, fill: d1 ? "__s" : solid, rx2: 3, inset: 1, sort: null })];
    svg = Plot.plot({ ...base, ...fillScale, y: { label: null, domain: [...new Set(sorted.map((r) => r.__x))], type: "band", padding: 0.2 }, x: { label: null, grid: true, tickFormat: axisTick(measure, catalog), nice: true }, marks });
  } else if (kind === "heatmap") {
    const lo = css("--seq-0"), hi = css("--seq-3");
    const dark = getComputedStyle(document.documentElement).colorScheme === "dark";  // dark ramp runs dark -> light
    const hmax = Math.max(...data.map((r) => r[measure] || 0)) || 1;
    const losses = data.some((r) => r[measure] < 0);                      // profit and loss: two colours that meet at zero
    const far = Math.max(...data.map((r) => Math.abs(r[measure] || 0))) || 1;
    const ink = (r) => (losses ? (Math.abs(r[measure] || 0) / far > 0.5 && !dark ? "#ffffff" : text) : ((r[measure] || 0) / hmax > 0.55) === dark ? "#0b0b0b" : "#ffffff");
    marks = [Plot.cell(data, { x: "__x", y: "__s", fill: measure, inset: 1, rx: 3 }), Plot.text(data, { x: "__x", y: "__s", text: (r) => fmt(r[measure], M.format), fill: ink, fontSize: 10 })];
    svg = Plot.plot({ ...base, marginLeft: 160, height: rowsHeight("__s", 200, 50),
      x: { ...xT, type: timeX ? "band" : "band", tickFormat: timeX ? (d) => monthLabel(d) : undefined }, y: { label: null, type: "band" }, color: losses ? { type: "diverging", pivot: 0, symmetric: true, domain: [-far, far], interpolate: "rgb", range: [css("--loss"), css("--surface-2"), css("--gain")] } : { type: "linear", range: [lo, hi], legend: false }, marks });
  }
  return { svg, kind, noHidden };
}

/** Attach hover tooltip + click cross-filter to a rendered chart. */
function interact(host, svg, { kind, data, spec, catalog, measure, order, colors, onPick, name }) {
  const [d0, d1] = spec.dimensions;
  const M = catalog.measures[measure];
  const timeX = catalog.dimensions[d0].kind === "time";
  const xLabel = (v) => (timeX ? monthLabel(v) : String(v));
  const row = (name, value, color) => {
    const r = el("div", "tr");
    const l = el("span", "tl");
    if (color) { const k = el("i", "k"); k.style.background = color; l.append(k); }
    l.append(document.createTextNode(name));
    r.append(l, el("b", "", value));
    return r;
  };
  if (kind === "line") {
    const hair = el("div", "hair");
    hair.hidden = true;
    host.append(hair);
    const xs = [...new Map(data.map((r) => [+toDate(r.__x) || r.__x, r.__x])).values()];
    const sx = svg.scale("x");
    const pos = xs.map((v) => sx.apply(v));
    host.addEventListener("pointermove", (e) => {
      const hb = host.getBoundingClientRect(), sb = svg.getBoundingClientRect();
      const px = e.clientX - sb.left;
      let best = 0;
      pos.forEach((p, i) => { if (Math.abs(p - px) < Math.abs(pos[best] - px)) best = i; });
      if (!pos.length || px < pos[0] - 20 || px > pos[pos.length - 1] + 20) { hair.hidden = true; hideTip(); return; }
      hair.hidden = false;
      hair.style.left = sb.left - hb.left + pos[best] + "px";
      const at = data.filter((r) => !r.__gap && String(+toDate(r.__x) || r.__x) === String(+toDate(xs[best]) || xs[best]));
      const box = el("div");
      box.append(el("div", "th", (name ? `${name} · ` : "") + xLabel(xs[best])));
      if (d1) {
        const vis = at.filter((r) => order.includes(r.__s)).sort((a, b) => (b[measure] || 0) - (a[measure] || 0));
        vis.forEach((r) => box.append(row(r.__s, fmtFull(r[measure]), colors[order.indexOf(r.__s)])));
      } else box.append(row(M.label, fmtFull(at[0]?.[measure]) + (M.unit === "%" ? "%" : ""), colors[0]));
      showTip(box, e.clientX, e.clientY);
    });
    host.addEventListener("pointerleave", () => { hair.hidden = true; hideTip(); });
    return;
  }
  // bars / cells: the mark is the hit target
  const sel = kind === "heatmap" ? 'g[aria-label="cell"] > *' : 'g[aria-label="bar"] > *';
  const rects = [...svg.querySelectorAll(sel)];
  const items = kind === "hbar" ? [...data].sort((a, b) => (b[measure] || 0) - (a[measure] || 0)) : data;
  rects.forEach((rc, i) => {
    const r = items[i];
    if (!r) return;
    rc.style.cursor = d0 && catalog.dimensions[d0].kind !== "time" ? "pointer" : "default";
    rc.setAttribute("tabindex", "0");
    rc.setAttribute("aria-label", `${xLabel(r.__x)}${r.__s ? ", " + r.__s : ""}: ${fmtFull(r[measure])}`);
    const show = (e) => {
      const box = el("div");
      box.append(el("div", "th", xLabel(r.__x) + (r.__s ? " · " + r.__s : "")));
      box.append(row(M.label, fmtFull(r[measure]) + (M.unit === "%" ? "%" : ""), kind === "heatmap" ? null : rc.getAttribute("fill")));
      const b = rc.getBoundingClientRect();
      showTip(box, e.clientX ?? b.right, e.clientY ?? b.top);
      rc.style.opacity = "0.8";
    };
    rc.addEventListener("pointermove", show);
    rc.addEventListener("focus", show);
    rc.addEventListener("pointerleave", () => { hideTip(); rc.style.opacity = ""; });
    rc.addEventListener("blur", () => { hideTip(); rc.style.opacity = ""; });
    rc.addEventListener("click", () => onPick && !timeX && onPick(d0, r.__x));
    rc.addEventListener("keydown", (e) => { if (e.key === "Enter") rc.dispatchEvent(new Event("click")); });
  });
}

const isOrdered = (catalog, d) => !!catalog.dimensions[d].ordered || catalog.dimensions[d].kind === "time";
/** Small multiples need a sequence to run along, and a second dimension to make one panel of each value. */
export const canSplit = (spec, catalog) => (spec.dimensions || []).length === 2 && !!spec.measures?.length && spec.dimensions.some((d) => isOrdered(catalog, d));

/**
 * Chart rows -> { x, by, panels: [{ name, data }], hidden } for one measure. Every panel has a row for every x (null where there is no
 * data, so the line breaks). Panels are ranked by total and cut to `top`, unless they have a natural order.
 */
export function splitPanels(spec, rows, catalog, measure, top) {
  const [d0, d1] = spec.dimensions;
  const [x, by] = isOrdered(catalog, d0) ? [d0, d1] : [d1, d0];
  const time = catalog.dimensions[x].kind === "time", values = catalog.dimensions[x].values;
  const key = (r) => (time ? +toDate(r[x]) : String(r[x]));
  let xs = [...new Set(rows.map(key))].sort((a, b) => (time ? a - b : values.indexOf(a) - values.indexOf(b)));
  if (time && xs.length) xs = monthsBetween(xs[0], xs.at(-1));
  const found = new Map();
  for (const r of rows) {
    const v = r[measure];
    if (v === null || v === undefined) continue;
    const name = String(r[by]);
    if (!found.has(name)) found.set(name, { name, total: 0, at: new Map() });
    const p = found.get(name);
    p.total += v;
    p.at.set(key(r), v);
  }
  let list = [...found.values()];
  if (isOrdered(catalog, by)) list.sort((a, b) => catalog.dimensions[by].values.indexOf(a.name) - catalog.dimensions[by].values.indexOf(b.name));
  else list = list.sort((a, b) => b.total - a.total).slice(0, top);
  const row = (p, k) => { const v = time ? new Date(k) : k, has = p.at.has(k); return { __x: v, [x]: v, __s: null, [measure]: has ? p.at.get(k) : null, __gap: !has }; };
  return { x, by, panels: list.map((p) => ({ name: p.name, data: xs.map((k) => row(p, k)) })), hidden: found.size - list.length };
}

const splitStates = new WeakMap();                                       // spec -> choices, so a filter change keeps them
function multiples(host, { spec, rows, catalog }) {
  if (!splitStates.has(spec)) splitStates.set(spec, { top: 12, same: true, measure: spec.measures[0] });
  const S = splitStates.get(spec);
  if (!spec.measures.includes(S.measure)) S.measure = spec.measures[0];
  const select = (cls, name, options, value, set) => {
    const s = el("select", cls);
    s.setAttribute("aria-label", name);
    for (const [v, text] of options) { const o = el("option", "", text); o.value = v; s.append(o); }
    s.value = value;
    s.onchange = () => { set(s.value); draw(); };
    return s;
  };
  const measureSel = select("sm-measure", "Measure", spec.measures.map((m) => [m, label(catalog, m)]), S.measure, (v) => (S.measure = v));
  const topSel = select("sm-top", "How many to show", [12, 24, 48].map((n) => [n, `Top ${n}`]), S.top, (v) => (S.top = Number(v)));
  const scaleSel = select("sm-scale", "Vertical scale", [["1", "Same scale"], ["", "Own scale each"]], S.same ? "1" : "", (v) => (S.same = !!v));
  measureSel.hidden = spec.measures.length < 2;
  const bar = el("div", "frow"), grid = el("div", "multiples"), info = el("p", "hint");
  bar.append(measureSel, topSel, scaleSel);
  host.append(bar, grid, info);
  const draw = () => {
    const m = S.measure, M = catalog.measures[m];
    const { x, by, panels, hidden } = splitPanels(spec, rows, catalog, m, S.top);
    topSel.hidden = panels.length + hidden <= 12 || isOrdered(catalog, by);
    const all = panels.flatMap((p) => p.data.map((r) => r[m])).filter((v) => v !== null);
    const domain = S.same && all.length ? [M.additive ? Math.min(0, ...all) : Math.min(...all), Math.max(...all)] : null;
    const gap = 14, room = innerWidthOf(host), cols = Math.max(1, Math.floor((room + gap) / (230 + gap)));
    const width = Math.floor((room - gap * (cols - 1)) / cols);
    grid.style.gridTemplateColumns = `repeat(${cols}, ${width}px)`;
    const one = { ...spec, dimensions: [x], measures: [m] }, colors = palette();
    grid.replaceChildren(...panels.map((p) => {
      const box = el("div", "panel"), chart = el("div");
      chart.style.position = "relative";
      const { svg } = oneChart({ data: p.data, spec: one, catalog, measure: m, kind: "line", width, colors, panel: { domain } });
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", `${p.name}, ${M.label}`);
      chart.append(svg);
      box.append(el("div", "panel-name", p.name), chart);
      interact(chart, svg, { kind: "line", data: p.data, spec: one, catalog, measure: m, order: null, colors, name: p.name });
      return box;
    }));
    info.textContent = !panels.length ? `No ${M.label.toLowerCase()} published for these filters.`
      : `${M.label}, one chart per ${label(catalog, by).toLowerCase()}. ${S.same ? "All charts share one vertical scale, so heights compare." : "Each chart has its own vertical scale: compare shapes, not heights."}${hidden ? ` ${hidden} smaller ones not shown.` : ""}`;
  };
  draw();
}

export function renderWidget(host, { spec, cols, rows, catalog, onPick, force, timeline, room }) {
  host.replaceChildren();
  let viz = force || chooseViz(spec, catalog);
  if (!rows.length) { host.append(el("div", "empty", "No rows match these filters.")); return viz; }
  if (viz === "kpi") { host.append(kpis(rows, spec, catalog)); return viz; }
  if (viz === "table" || !spec.measures.length) { host.append(tableView(cols, rows, catalog)); return "table"; }
  if (viz === "treemap") { renderTreemap(host, { spec, rows, catalog, onPick, showTip, hideTip, room }); return viz; }
  if (viz === "quadrant") { renderQuadrant(host, { spec, rows, catalog, onPick, showTip, hideTip, room }); return viz; }
  if (viz === "multiples") { multiples(host, { spec, rows, catalog }); return viz; }
  if (viz === "bar3d" || viz === "surface3d") { renderBlocks(host, { spec, rows, catalog, onPick, showTip, hideTip, room }); return viz; }
  if (viz === "map3d") { renderMap(host, { spec, rows, catalog, onPick, showTip, hideTip, timeline, room }); return viz; }
  let data = prep(rows, spec, catalog);
  if (viz === "line" || (viz !== "bar" && viz !== "heatmap")) data = withGaps(data, spec, catalog);
  const d0 = spec.dimensions[0];
  const colors = palette();
  const d1 = spec.dimensions[1];
  let order = null, hidden = 0;
  if (d1) {
    const all = seriesOrder(data, spec.measures[0]);
    order = all.slice(0, MAX_SERIES);
    hidden = all.length - order.length;
  }
  const nCats = new Set(data.map((r) => r.__x)).size;
  let kind = viz;
  const ordered = !!catalog.dimensions[d0].ordered;                      // fiscal years / months keep their natural order
  if (kind === "bar" && !d1 && !ordered && (nCats > 8 || String([...new Set(data.map((r) => r.__x))].join("")).length > 70)) kind = "hbar";
  if (kind === "heatmap" && !d1) kind = "bar";
  const width = Math.max(260, host.clientWidth - 4);
  const multi = spec.measures.length > 1;
  if (d1 && kind !== "heatmap") host.append(legend(order, colors, hidden));
  const grid = el("div");
  if (multi) { grid.style.cssText = "display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(280px,1fr))"; }
  host.append(grid);
  const perRow = multi ? Math.max(1, Math.min(spec.measures.length, 2, Math.floor((width + 8) / 288))) : 1;   // the grid is auto-fit with 280px minimum: one column on a phone
  const lines = multi ? Math.ceil(spec.measures.length / 2) : 1;
  const tall = room ? Math.floor((room - 30) / lines) - (multi ? 30 : 10) : 0;
  for (const m of spec.measures) {
    const cell = el("div");
    cell.style.position = "relative";
    if (multi) cell.append(el("div", "hint", label(catalog, m)));
    const w = multi ? Math.max(260, Math.floor((width - 8 * (perRow - 1)) / perRow)) : width;
    const { svg } = oneChart({ data, spec, catalog, measure: m, kind: kind === "heatmap" && multi ? "bar" : kind, width: w, colors, order, tall });
    cell.append(svg);
    grid.append(cell);
    interact(cell, svg, { kind, data: d1 && kind !== "heatmap" ? data.filter((r) => order.includes(r.__s)) : data, spec, catalog, measure: m, order, colors, onPick });
  }
  return kind;
}

export function toCsv(cols, rows) {
  const esc = (v) => { const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}
