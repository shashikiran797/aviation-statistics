// 3D route map: city pairs as arcs over India, city totals as columns.
import { fmt, fmtFull, monthLabel, toDate } from "./format.js";
import { PLACES, INDIA } from "./geo.js";
import { project, innerWidthOf, themeColors, makeCanvas, orbit, trace, facing, mix, str, el, clamp, rampSwatch, refit, FONT } from "./camera3d.js";

const MAP_FACTS = new Set(["route_monthly"]);                       // facts whose places are all in geo.js
const ORIGIN = new Set(["origin", "origin_city"]), DEST = new Set(["destination", "destination_city"]);
const TOPS = [25, 50, 100, 250, 500];
const CENTER = [82.5, 21.8], KX = Math.cos((22 * Math.PI) / 180);    // degrees of longitude are shorter than degrees of latitude
const ARC_STEPS = 28, COLUMN_MAX = 6;

/** Can this chart be drawn on the map? It needs both ends of a trip: Route, or an origin plus a destination. */
export function canMap(spec) {
  const d = spec.dimensions || [];
  if (!MAP_FACTS.has(spec.fact) || !spec.measures?.length) return false;
  return d.length === 1 ? d[0] === "route" : d.length === 2 && d.some((x) => ORIGIN.has(x)) && d.some((x) => DEST.has(x));
}

const world = ([lon, lat]) => [(lon - CENTER[0]) * KX, lat - CENTER[1]];

/**
 * Chart rows -> { flows, cities, missing } for one measure, both sorted high to low. A city's total counts arrivals and departures.
 * Origin/destination rows are added up per pair unless `directed`.
 */
export function routeFlows(spec, rows, measure, directed = false) {
  const o = spec.dimensions.find((d) => ORIGIN.has(d)), t = spec.dimensions.find((d) => DEST.has(d));
  const flows = new Map(), cities = new Map(), missing = new Set();
  for (const r of rows) {
    const v = r[measure];
    if (!v) continue;                                               // null = not published
    let [from, to] = o ? [String(r[o]), String(r[t])] : String(r.route).split(" – ");
    const unknown = [from, to].filter((p) => !PLACES[p]);
    if (unknown.length) { unknown.forEach((p) => missing.add(p)); continue; }
    if (!(o && directed) && from > to) [from, to] = [to, from];
    for (const c of new Set([from, to])) cities.set(c, (cities.get(c) || 0) + v);
    if (from === to) continue;                                      // nothing to draw between a city and itself
    const key = `${from}|${to}`;
    const f = flows.get(key) || { from, to, name: `${from} ${o && directed ? "→" : "–"} ${to}`, value: 0 };
    f.value += v;
    flows.set(key, f);
  }
  const taken = new Set();
  const high = (key) => (a, b) => b[key] - a[key] || (a.name < b.name ? -1 : 1);
  const list = [...cities].map(([name, total]) => ({ name, total })).sort(high("total"));
  for (const c of list) {                                           // two DGCA labels for one airport stand side by side
    let [x, z] = world(PLACES[c.name]);
    while (taken.has(`${x},${z}`)) x += 0.4;
    taken.add(`${x},${z}`);
    Object.assign(c, { x, z });
  }
  return { flows: [...flows.values()].sort(high("value")), cities: list, missing: [...missing].sort() };
}

/**
 * Rows that also carry `period` -> one entry per month from first to last: { month (ms), data (routeFlows result, or null when the
 * month has no figures at all, which is not the same as no traffic) }.
 */
export function monthFrames(spec, rows, measure, directed = false) {
  const by = new Map();
  for (const r of rows) { const k = +toDate(r.period); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  if (!by.size) return [];
  const out = [], last = Math.max(...by.keys());
  for (const d = new Date(Math.min(...by.keys())); +d <= last; d.setUTCMonth(d.getUTCMonth() + 1)) {
    const mine = by.get(+d);
    out.push({ month: +d, data: mine?.some((r) => r[measure] !== null && r[measure] !== undefined) ? routeFlows(spec, mine, measure, directed) : null });
  }
  return out;
}

/** Traffic at fractional index t between two months. A month without figures shows the last known one, marked `stale`. */
export function between(frames, t) {
  const i = Math.max(0, Math.min(frames.length - 1, Math.floor(t + 1e-6))), u = Math.max(0, t - i), a = frames[i].data, b = frames[i + 1]?.data;
  if (!a) { for (let j = i; j >= 0; j--) if (frames[j].data) return { ...frames[j].data, stale: true }; return { flows: [], cities: [], missing: [], stale: true }; }
  if (u < 0.001 || !b) return a;
  const blend = (xs, ys, key, field) => {
    const to = new Map(ys.map((y) => [y[key], y])), out = xs.map((x) => ({ ...x, [field]: x[field] + ((to.get(x[key])?.[field] || 0) - x[field]) * u })), had = new Set(xs.map((x) => x[key]));
    for (const y of ys) if (!had.has(y[key])) out.push({ ...y, [field]: y[field] * u });
    return out.sort((p, q) => q[field] - p[field]);
  };
  return { flows: blend(a.flows, b.flows, "name", "value"), cities: blend(a.cities, b.cities, "name", "total"), missing: a.missing };
}

function segmentDistance(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

const states = new WeakMap();                                        // spec -> camera and choices, so a filter change keeps the view

/** `timeline`: optional async function giving the same rows split by month (with a `period`), for playing the map over time. */
export function renderMap(host, { spec, rows, catalog, onPick, showTip, hideTip, timeline, room }) {
  const W = innerWidthOf(host), H = room ? Math.max(260, room - 180) : Math.round(W < 600 ? W : clamp(W * 0.5, 380, 640));
  const home = () => ({ yaw: -0.1, pitch: 0.8, dist: Math.max(62, (74 * H) / W), tx: 0, tz: 0 });
  if (!states.has(spec)) states.set(spec, { view: home(), focus: "", top: 100, directed: false, measure: spec.measures[0], at: null });
  const S = states.get(spec);
  refit(S, home);
  if (!spec.measures.includes(S.measure)) S.measure = spec.measures[0];
  const byRoute = spec.dimensions[0] === "route";

  const C = themeColors();
  const { canvas, ctx, clear } = makeCanvas("map3d", W, H);

  const option = (value, textContent) => el("option", { value, textContent });
  const measureSel = el("select", { ariaLabel: "Measure", className: "m3-measure" }, ...spec.measures.map((m) => option(m, catalog.measures[m].label)));
  measureSel.value = S.measure;
  const citySel = el("select", { ariaLabel: "City", className: "m3-city" });
  const topSel = el("select", { ariaLabel: "Number of routes", className: "m3-top" }, ...TOPS.map((n) => option(n, `Top ${n} routes`)), option(0, "All routes"));
  topSel.value = S.top;
  const dirSel = el("select", { ariaLabel: "Directions", className: "m3-dir" }, option("", "Both directions"), option("1", "Each direction"));
  dirSel.value = S.directed ? "1" : "";
  dirSel.hidden = byRoute;
  const info = el("p", { className: "hint m3-info" });
  const legend = el("div", { className: "v3-legend" });

  const play = el("button", { className: "m3-play", type: "button", textContent: "▶ Play over time" });
  const slider = el("input", { className: "m3-time", type: "range", min: 0, step: 1, ariaLabel: "Month" });
  const whole = el("button", { className: "m3-all", type: "button", textContent: "All months together" });
  const timeBar = el("div", { className: "frow m3-timebar" }, play, slider, whole);

  let all, data, shown, cities, hot = null, queued = false;
  let split = null, frames = null, peaks = null, running = 0;            // rows by month; per-month traffic; largest values over all months
  const spots = new Map();                                               // a city keeps its place whatever the month

  function load() {
    all = routeFlows(spec, rows, S.measure, S.directed);
    spots.clear();
    all.cities.forEach((c) => spots.set(c.name, c));
    if (!spots.has(S.focus)) S.focus = "";
    citySel.replaceChildren(option("", "All cities"), ...all.cities.map((c) => option(c.name, c.name)));
    citySel.value = S.focus;
    if (split) {
      frames = monthFrames(spec, split, S.measure, S.directed);
      peaks = { flow: 1, city: 1 };
      for (const { data: d } of frames) {
        for (const f of d?.flows || []) if ((!S.focus || f.from === S.focus || f.to === S.focus) && f.value > peaks.flow) peaks.flow = f.value;
        if (d?.cities[0]?.total > peaks.city) peaks.city = d.cities[0].total;
      }
      slider.max = frames.length - 1;
      S.at = clamp(S.at ?? 0, 0, Math.max(0, frames.length - 1));
    }
    hot = null;
    refresh();
  }

  function refresh() {
    const M = catalog.measures[S.measure], moving = S.at !== null && frames?.length;
    data = moving ? between(frames, S.at) : all;
    const of = S.focus ? data.flows.filter((f) => f.from === S.focus || f.to === S.focus) : data.flows;
    shown = S.top ? of.slice(0, S.top) : of;
    const linked = new Set(shown.flatMap((f) => [f.from, f.to]));
    cities = S.focus ? data.cities.filter((c) => c.name === S.focus || linked.has(c.name)) : data.cities;
    const max = moving ? peaks.flow : shown[0]?.value || 1, tallest = moving ? peaks.city : data.cities[0]?.total || 1;
    for (const c of cities) { const p = spots.get(c.name) || c; c.x = p.x; c.z = p.z; c.h = (c.total / tallest) * COLUMN_MAX; }
    const at = new Map([...data.cities, ...all.cities].map((c) => [c.name, c]));
    shown.forEach((f) => {
      const a = spots.get(f.from) || at.get(f.from), b = spots.get(f.to) || at.get(f.to);
      const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
      const t = Math.sqrt(f.value / max);
      f.color = str(C.shade(t));
      f.width = 0.7 + 4.8 * (f.value / max);
      f.alpha = (0.45 + 0.5 * t) * (data.stale ? 0.35 : 1);
      const peak = 0.5 + len * 0.26, side = S.directed && !byRoute ? 0.1 : 0;   // opposite directions bow to opposite sides
      f.path = Array.from({ length: ARC_STEPS + 1 }, (_, i) => {
        const u = i / ARC_STEPS, k = 4 * u * (1 - u);
        return [a.x + dx * u - dz * side * k, peak * k, a.z + dz * u + dx * side * k];
      });
    });
    if (hot) hot = (hot.path ? shown : cities).find((x) => x.name === hot.name) || null;   // the same thing, in the new month
    const unit = M.label.toLowerCase();
    info.textContent = !all.flows.length ? `No ${unit} published for these filters.`
      : `${shown.length.toLocaleString()} of ${of.length.toLocaleString()} routes${S.focus ? ` from or to ${S.focus}` : ""}. Click a city to see only its routes. `
        + (S.directed && !byRoute ? "Each route bows to the left of its direction of travel. " : "") + "Drag to rotate, shift-drag to move, Ctrl + scroll to zoom."
        + (moving ? " Colours and heights use one scale for all months." : "")
        + (all.missing.length ? ` Not on the map (no coordinates): ${all.missing.join(", ")}.` : "");
    const col = el("i", { className: "v3-col" });
    col.style.background = str(C.accent);
    legend.replaceChildren(...(all.flows.length ? [
      el("span", {}, document.createTextNode("Route"), rampSwatch(C.shade), document.createTextNode(`up to ${fmt(max, M.format)}${moving ? " a month" : ""}`)),
      el("span", {}, col, document.createTextNode(`City total, arriving + departing (tallest ${fmt(tallest, M.format)})`)),
    ] : []));
    if (moving) { slider.value = Math.round(S.at); slider.ariaValueText = monthLabel(frames[Math.round(S.at)].month); }
    canvas.dataset.caption = [M.label, moving && monthLabel(frames[Math.round(S.at)].month), S.focus && `Routes from or to ${S.focus}`].filter(Boolean).join(" · ");   // for the picture
    if (!running) canvas.setAttribute("aria-label", `3D map of India. ${M.label}${moving ? `, ${monthLabel(frames[Math.round(S.at)].month)}` : ""}${S.focus ? `, ${S.focus}` : ""}. Largest: ${shown.slice(0, 5).map((f) => `${f.name} ${fmt(f.value, M.format)}`).join(", ")}. Use the table view for all values.`);
    draw();
  }

  // ---- playing through the months
  const STEP_MS = 170;
  const buttons = () => { play.textContent = running ? "❚❚ Pause" : "▶ Play over time"; slider.hidden = whole.hidden = S.at === null; };
  function stop() { cancelAnimationFrame(running); running = 0; if (S.at !== null && frames) S.at = Math.min(frames.length - 1, Math.round(S.at)); buttons(); }
  async function fetchMonths() {
    if (split) return;
    play.disabled = true;
    play.textContent = "Loading months…";
    try { split = await timeline(); } finally { play.disabled = false; }
  }
  function start() {
    const last = frames.length - 1, from = S.at >= last ? 0 : S.at, t0 = performance.now();
    const tick = (now) => {
      if (!canvas.isConnected) { running = 0; return; }
      S.at = Math.min(last, from + Math.max(0, now - t0) / STEP_MS);
      if (S.at >= last) { stop(); refresh(); return; }
      running = requestAnimationFrame(tick);
      refresh();
    };
    running = requestAnimationFrame(tick);
    buttons();
  }
  play.onclick = async () => {
    if (running) { stop(); refresh(); return; }
    try { await fetchMonths(); } catch (e) { buttons(); info.textContent = `Could not load the months: ${e.message}`; return; }
    if (!canvas.isConnected) return;
    if (!frames) load();
    if (frames.length < 2) { S.at = null; buttons(); info.textContent = "Not enough months to play."; return; }
    start();
  };
  slider.oninput = () => { if (running) { cancelAnimationFrame(running); running = 0; } S.at = Number(slider.value); buttons(); refresh(); };
  whole.onclick = () => { stop(); S.at = null; hot = null; buttons(); refresh(); };

  function strokePath(points, width, style, alpha) {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    trace(ctx, points);
    ctx.stroke();
  }

  function paint() {
    queued = false;
    const P = (x, y, z) => project(S.view, W, H, x, y, z);
    clear();
    ctx.beginPath();
    for (const ring of INDIA) {
      ring.forEach((c, i) => { const [x, z] = world(c), p = P(x, 0, z); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); });
      ctx.closePath();
    }
    ctx.fillStyle = C.floor; ctx.fill();
    ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.stroke();

    const scale = clamp(Math.sqrt(home().dist / S.view.dist), 0.7, 2);
    for (const f of shown) f.screen = f.path.map((p) => P(...p));
    const related = (f) => !hot || hot === f || f.from === hot.name || f.to === hot.name;
    for (let i = shown.length - 1; i >= 0; i--) {                   // largest last, on top
      const f = shown[i];
      if (f !== hot) strokePath(f.screen, f.width * scale, f.color, related(f) ? f.alpha : 0.12);
    }
    if (hot?.path) {
      strokePath(hot.screen, hot.width * scale + 4, C.halo, 1);
      strokePath(hot.screen, hot.width * scale + 1.5, C.text, 1);
    }

    for (const c of cities) { c.foot = P(c.x, 0, c.z); c.head = P(c.x, c.h, c.z); }
    ctx.lineWidth = 0.5;
    for (const c of [...cities].sort((a, b) => b.foot[2] - a.foot[2])) {
      ctx.globalAlpha = !hot || hot === c || hot.from === c.name || hot.to === c.name || hot.total ? 0.95 : 0.4;
      const r = 0.08 + 0.14 * Math.sqrt(c.h / COLUMN_MAX), corner = [[-r, -r], [r, -r], [r, r], [-r, r]];
      const low = corner.map(([x, z]) => P(c.x + x, 0, c.z + z)), top = corner.map(([x, z]) => P(c.x + x, c.h, c.z + z));
      const face = (pts, dark) => {
        trace(ctx, pts);
        ctx.closePath();
        ctx.fillStyle = str(mix(C.accent, [0, 0, 0], dark)); ctx.fill();
      };
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4, quad = [low[i], low[j], top[j], top[i]];
        if (facing(quad)) face(quad, i % 2 ? 0.34 : 0.18);
      }
      face(top, 0);
    }

    if (S.at !== null && frames) {
      const f = frames[Math.round(S.at)], total = data.flows.reduce((t, x) => t + (!S.focus || x.from === S.focus || x.to === S.focus ? x.value : 0), 0), size = W < 600 ? 22 : 30;
      ctx.globalAlpha = 1; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.fillStyle = C.text; ctx.font = `700 ${size}px ${FONT}`;
      ctx.fillText(new Date(f.month).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }), 12, size + 4);
      ctx.fillStyle = C.text2; ctx.font = `13px ${FONT}`;
      ctx.fillText(data.stale ? "No figures for this month" : `${fmt(total, catalog.measures[S.measure].format)} ${S.focus ? `from or to ${S.focus}` : "in total"}`, 12, size + 24);
    }

    // names: the hovered ones first, then by size, skipping any that would overlap
    const first = (c) => (c === hot || c.name === S.focus || hot?.from === c.name || hot?.to === c.name ? 0 : 1);
    const boxes = [];
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.globalAlpha = 1;
    for (const c of [...cities].sort((a, b) => first(a) - first(b))) {
      if (boxes.length >= (W < 600 ? 10 : 24)) break;
      ctx.font = `${first(c) ? 500 : 700} 12px ${FONT}`;
      const w = ctx.measureText(c.name).width / 2 + 3, x = c.head[0], y = c.head[1] - 7;
      if (x < w || x > W - w || y < 12 || y > H) continue;
      if (boxes.some((b) => Math.abs(b[0] - x) < b[2] + w && Math.abs(b[1] - y) < 15)) continue;
      boxes.push([x, y, w]);
      ctx.lineWidth = 3; ctx.strokeStyle = C.halo; ctx.strokeText(c.name, x, y);
      ctx.fillStyle = C.text; ctx.fillText(c.name, x, y);
    }
  }
  function draw() { if (!queued) { queued = true; requestAnimationFrame(() => canvas.isConnected && paint()); } }

  /** City or route under the pointer; a city wins because it is the smaller target. */
  function pick(px, py) {
    let best = null, near = 9;
    for (const c of cities) { const d = c.foot ? segmentDistance(px, py, c.foot, c.head) : 99; if (d < near) { near = d; best = c; } }
    if (best) return best;
    near = 6;
    for (const f of shown) {
      for (let i = 1; f.screen && i < f.screen.length; i++) {
        const d = segmentDistance(px, py, f.screen[i - 1], f.screen[i]);
        if (d < near - 0.5) { near = d; best = f; }                 // on a tie the larger route (earlier) wins
      }
    }
    return best;
  }

  function tip(item, e) {
    const M = catalog.measures[S.measure];
    const line = (name, value) => el("div", { className: "tr" }, el("span", { className: "tl", textContent: name }), el("b", { textContent: fmtFull(value) }));
    const box = el("div", {}, el("div", { className: "th", textContent: item.name }));
    if (item.path) box.append(line(M.label, item.value));
    else {
      box.append(line(`${M.label}, arriving + departing`, item.total), el("div", { className: "th", textContent: "Largest routes" }));
      for (const f of data.flows.filter((x) => x.from === item.name || x.to === item.name).slice(0, 3)) box.append(line(f.name, f.value));
    }
    showTip(box, e.clientX, e.clientY);
  }

  const controls = orbit(canvas, {
    state: S, home, H, reach: 18, draw,
    hover: (x, y, e) => {
      const h = pick(x, y);
      if (h !== hot) { hot = h; canvas.style.cursor = h && (!h.path || byRoute) ? "pointer" : "grab"; draw(); }
      h ? tip(h, e) : hideTip();
    },
    leave: () => { hideTip(); if (hot) { hot = null; draw(); } },
    tap: (x, y, e) => {
      const h = pick(x, y);
      if (h && !h.path) { S.focus = S.focus === h.name ? "" : h.name; hideTip(); load(); }
      else if (h && byRoute && onPick) { hideTip(); onPick("route", h.name); }
      else if (h) { hot = h; tip(h, e); draw(); }                   // touch has no hover: a tap shows the numbers
    },
  });

  measureSel.onchange = () => { S.measure = measureSel.value; load(); };
  citySel.onchange = () => { S.focus = citySel.value; load(); };
  topSel.onchange = () => { S.top = Number(topSel.value); load(); };
  dirSel.onchange = () => { S.directed = !!dirSel.value; load(); };
  measureSel.hidden = spec.measures.length < 2;
  host.append(el("div", { className: "frow" }, measureSel, citySel, topSel, dirSel, ...controls), canvas, ...(timeline ? [timeBar] : []), legend, info);
  canvas.paint = paint;
  canvas.inspect = () => ({ flows: shown, cities, view: S.view, at: S.at, month: S.at !== null && frames ? frames[Math.round(S.at)].month : null, stale: !!data.stale, playing: !!running });    // test hook
  buttons();
  load();
  if (S.at !== null && timeline) fetchMonths().then(() => { if (canvas.isConnected) { buttons(); load(); } }, () => { S.at = null; buttons(); });   // filters changed while a month was showing
}
