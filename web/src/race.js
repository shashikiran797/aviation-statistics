// Videos: an animated line chart drawn on a canvas, so the same frames can be previewed and recorded with MediaRecorder
// (nothing leaves the browser). Used for any dashboard chart over time, and for the "city race" (a city's partner states).
//
// A "race" is { title, subtitle, labels[], series: [{name, values[] (null = no data)}], format, zero, note, name }.
import { STATE_OF } from "./states.js";
import { fmt, monthLabel, toDate } from "./format.js";

const W = 1080, H = 1920, HOLD_SEC = 2.5, MAX_SERIES = 8;
/** Yearly data moves slowly enough to read; long monthly series are compressed to about 18 seconds. */
const secPerStep = (n) => Math.min(1.7, 18 / Math.max(1, n - 1));
// The video follows the app's light/dark theme; line colours are darker on the light background so they stay readable.
const THEMES = {
  dark: {
    bg: ["#1d2044", "#0d101f"], title: "#f4f5fb", sub: "#9da3c0", axis: "#8b91ae", note: "#6f7591", value: "#fff", ring: "#fff",
    watermark: "rgba(255,255,255,0.16)", grid: "rgba(255,255,255,0.09)",
    lines: ["#f5a94d", "#6aa8f0", "#4ecb93", "#f07470", "#c59bf5", "#e6d35a", "#45d0dc", "#f28cc0", "#b8bfcc", "#a6d65c", "#d99a6c", "#8f8cf0"],
  },
  light: {
    bg: ["#ffffff", "#eef0f7"], title: "#12142b", sub: "#4d5270", axis: "#5f6480", note: "#6f7591", value: "#12142b", ring: "#fff",
    watermark: "rgba(18,20,43,0.10)", grid: "rgba(18,20,43,0.12)",
    lines: ["#c96a00", "#2368c4", "#0f8a5a", "#cf3b3a", "#7b49c4", "#8a7500", "#007f8c", "#c23d83", "#5d6678", "#4f7f12", "#96572b", "#4a46b8"],
  },
};
const currentTheme = () => THEMES[getComputedStyle(document.documentElement).colorScheme === "dark" ? "dark" : "light"];
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

const q = (s) => `'${String(s).replaceAll("'", "''")}'`;

/** Passengers (both directions) per calendar year between `city` and every other city. */
export function raceSql(city) {
  return `SELECT p.calendar_year AS year, CASE WHEN o.city = ${q(city)} THEN d.city ELSE o.city END AS partner, SUM(f.pax) AS pax
FROM fact_route_monthly f
JOIN dim_place o ON f.origin_key = o.place_key
JOIN dim_place d ON f.dest_key = d.place_key
JOIN dim_period p ON f.period_key = p.period_key
WHERE (o.city = ${q(city)}) <> (d.city = ${q(city)})
GROUP BY 1, 2`;
}

/** rows {year, partner, pax} -> the top `n` series (ranked by the last year), one value per year, 0 where there were no flights. */
export function buildSeries(rows, years, groupBy, n) {
  const totals = new Map();
  for (const r of rows) {
    const i = years.indexOf(r.year);
    if (i < 0) continue;
    const name = groupBy === "state" ? STATE_OF[r.partner] || "Other" : r.partner;
    if (!totals.has(name)) totals.set(name, years.map(() => 0));
    totals.get(name)[i] += r.pax;
  }
  return [...totals].map(([name, values]) => ({ name, values }))
    .sort((a, b) => b.values.at(-1) - a.values.at(-1))
    .slice(0, n);
}

/** Monotone cubic interpolation at fractional index t: smooth, never overshoots a real value, and null across gaps. */
export function valueAt(v, t) {
  if (v.length < 2) return v[0] ?? null;
  const i = Math.max(0, Math.min(Math.floor(t), v.length - 2));
  const u = Math.max(0, Math.min(t - i, 1));
  if (u < 1e-9) return v[i];
  if (u > 1 - 1e-9) return v[i + 1];
  if (v[i] === null || v[i + 1] === null) return null;
  const slope = (k) => {
    const before = v[k - 1] ?? null, after = v[k + 1] ?? null;
    const a = before !== null ? v[k] - before : after - v[k];
    const b = after !== null ? after - v[k] : a;
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * v[i] + (u3 - 2 * u2 + u) * slope(i) + (-2 * u3 + 3 * u2) * v[i + 1] + (u3 - u2) * slope(i + 1);
}

/** Push labels apart so none overlap, keeping their order and staying inside [min, max]. `ys` are the wanted centres. */
export function spread(ys, gap, min, max) {
  const order = ys.map((y, i) => [y, i]).sort((a, b) => a[0] - b[0]);
  const out = [];
  let prev = min - gap;
  for (const [y, i] of order) prev = out[i] = Math.max(y, prev + gap);
  let next = max + gap;
  for (const [, i] of order.reverse()) next = out[i] = Math.min(out[i], next - gap);
  return out;
}

function niceStep(max) {
  const raw = max / 4, mag = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
}

function wrap(ctx, text, maxWidth) {
  const lines = [""];
  for (const word of text.split(" ")) {
    const next = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && lines.at(-1)) lines.push(word);
    else lines[lines.length - 1] = next;
  }
  return lines;
}

/** Draw the frame at fractional index t (0 = first label, labels.length - 1 = last). */
export function drawFrame(ctx, race, t) {
  const { title, subtitle, labels, format, zero, note } = race;
  const theme = currentTheme();
  const series = race.series.map((s, i) => ({ ...s, color: theme.lines[i % theme.lines.length] }));
  const bg = ctx.createRadialGradient(W / 2, 200, 50, W / 2, 200, 1400);
  bg.addColorStop(0, theme.bg[0]);
  bg.addColorStop(1, theme.bg[1]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";

  const text = (s, x, y, size, color, weight = 400, maxW) => { ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.fillText(s, x, y, maxW); };
  const size = title.length > 40 ? 66 : 84;
  ctx.font = `800 ${size}px ${FONT}`;
  let y = 170;
  for (const line of wrap(ctx, title, W - 140)) { text(line, 70, y, size, theme.title, 800); y += size + 10; }
  ctx.font = `400 38px ${FONT}`;
  y -= 20;
  for (const line of wrap(ctx, subtitle, W - 140)) { text(line, 70, y, 38, theme.sub); y += 52; }

  const left = 170, right = W - 340, top = y + 90, bottom = H - 190;
  const span = Math.max(1, t);                                     // the x axis stretches as time is revealed
  const shown = Math.floor(t + 1e-6);
  const now = series.map((s) => valueAt(s.values, t));
  const seen = [...series.flatMap((s) => s.values.slice(0, shown + 1)), ...now].filter((v) => v !== null);
  const hi = Math.max(...seen, 0), lo = zero || !seen.length ? 0 : Math.min(...seen);
  const pad = (hi - lo) * 0.06 || 1;
  const ymax = hi + pad, ymin = zero ? 0 : lo - pad;
  const X = (i) => left + (i / span) * (right - left);
  const Y = (v) => bottom - ((v - ymin) / (ymax - ymin)) * (bottom - top);

  ctx.textAlign = "right";
  text(labels[Math.min(labels.length - 1, Math.round(t))], W - 60, top + 150, 200, theme.watermark, 800, W - 200);
  const step = niceStep(ymax - ymin);
  ctx.strokeStyle = theme.grid;
  ctx.lineWidth = 2;
  for (let v = Math.ceil(ymin / step) * step; v <= ymax; v += step) {
    ctx.beginPath(); ctx.moveTo(left, Y(v)); ctx.lineTo(right, Y(v)); ctx.stroke();
    text(fmt(v, format), left - 22, Y(v) + 11, 30, theme.axis);
  }
  ctx.textAlign = "center";
  const every = Math.ceil((span + 1) / 5);
  for (let i = 0; i <= shown && i < labels.length; i += every) text(labels[i], X(i), bottom + 55, 30, theme.axis);

  ctx.lineWidth = series[0] && labels.length > 40 ? 6 : 9;
  ctx.lineJoin = ctx.lineCap = "round";
  const du = Math.min(0.1, t / 20 || 0.1);
  for (const s of series) {
    ctx.strokeStyle = s.color;
    ctx.beginPath();
    let pen = false;
    const point = (u) => {
      const v = valueAt(s.values, u);
      if (v === null) { pen = false; return; }
      pen ? ctx.lineTo(X(u), Y(v)) : ctx.moveTo(X(u), Y(v));
      pen = true;
    };
    for (let k = 0; k * du < t; k++) point(k * du);
    point(t);
    ctx.stroke();
  }
  const live = series.map((s, i) => ({ ...s, v: now[i] })).filter((s) => s.v !== null);   // no dot or label inside a gap
  for (const s of live) {
    ctx.beginPath(); ctx.arc(X(t), Y(s.v), 15, 0, 2 * Math.PI);
    ctx.fillStyle = s.color; ctx.fill();
    ctx.lineWidth = 5; ctx.strokeStyle = theme.ring; ctx.stroke();
  }
  const gap = Math.min(96, (bottom - top) / Math.max(1, live.length));
  const labelY = spread(live.map((s) => Y(s.v)), gap, top, bottom - 20);
  ctx.textAlign = "left";
  live.forEach((s, i) => {
    const x = X(t) + 34, maxW = W - x - 24;
    text(s.name, x, labelY[i] - 8, 32, s.color, 700, maxW);
    text(fmt(s.v, format), x, labelY[i] + 34, 40, theme.value, 800, maxW);
  });

  text("Source: DGCA India air transport statistics", 70, H - 78, 28, theme.axis);
  if (note) text(note, 70, H - 38, 24, theme.note, 400, W - 140);
}

const TIME_DIMS = ["period", "fy", "quarter"];

/** Charts that can play as a video: measures over a timeline, optionally split by one other dimension. */
export function canAnimate(spec) {
  const dims = spec.dimensions || [];
  return spec.viz !== "table" && !!spec.measures?.length && dims.length <= 2 && !dims.includes("month") && dims.some((d) => TIME_DIMS.includes(d));
}

const monthsBetween = (a, b) => {
  const out = [];
  for (const d = new Date(a); d <= b; d.setUTCMonth(d.getUTCMonth() + 1)) out.push(+d);
  return out;
};

/**
 * Chart rows -> labels and series for one measure.
 * `partial` lists fiscal years / quarters the data only partly covers; they are left out so they do not look like a collapse.
 */
export function chartSeries(spec, rows, measure, partial = []) {
  const time = spec.dimensions.find((d) => TIME_DIMS.includes(d));
  const split = spec.dimensions.find((d) => d !== time);
  const key = (r) => (time === "period" ? +toDate(r[time]) : String(r[time]));
  const kept = rows.filter((r) => !partial.includes(String(r[time])));
  let keys = [...new Set(kept.map(key))].sort((a, b) => (a < b ? -1 : 1));
  if (time === "period" && keys.length) keys = monthsBetween(keys[0], keys.at(-1));   // a month with no data is a gap, not skipped
  const at = new Map(keys.map((k, i) => [k, i]));
  const bySeries = new Map();
  for (const r of kept) {
    const name = split ? String(r[split]) : "";
    if (!bySeries.has(name)) bySeries.set(name, keys.map(() => null));
    bySeries.get(name)[at.get(key(r))] = r[measure] ?? null;
  }
  const total = (v) => v.reduce((a, b) => a + (b || 0), 0);
  const series = [...bySeries].map(([name, values]) => ({ name, values }))
    .sort((a, b) => total(b.values) - total(a.values))                       // same ranking as the dashboard legend
    .slice(0, MAX_SERIES);
  return { labels: keys.map((k) => (time === "period" ? monthLabel(k) : k)), series, hidden: bySeries.size - series.length };
}

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

/** Only whole calendar years, so a partial year never looks like a collapse in traffic. */
async function loadYears(db) {
  const { rows } = await db.query("SELECT DISTINCT period_key FROM fact_route_monthly ORDER BY 1");
  const keys = rows.map((r) => r.period_key);
  const have = new Set(keys), years = [], missing = [];
  for (let y = Math.floor(keys[0] / 100); y <= Math.floor(keys.at(-1) / 100); y++) {
    if (y * 100 + 1 < keys[0] || y * 100 + 12 > keys.at(-1)) continue;
    years.push(y);
    for (let m = 1; m <= 12; m++) if (!have.has(y * 100 + m)) missing.push(new Date(Date.UTC(y, m - 1)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }));
  }
  return { years, note: missing.length ? `No DGCA data for ${missing.join(", ")}; those years are slightly low.` : "" };
}

/** Preview canvas with play, scrub and download. `show(race)` loads a chart; `controls` are disabled while recording. */
function player(controls = []) {
  const play = el("button", { id: "race-play", textContent: "▶ Play" });
  const record = el("button", { id: "race-record", className: "primary", textContent: "⤓ Download video" });
  const scrub = el("input", { id: "race-scrub", type: "range", min: 0, step: 0.01, ariaLabel: "Time" });
  const canvas = el("canvas", { id: "race-canvas", width: W, height: H });
  canvas.setAttribute("role", "img");
  const status = el("p", { className: "hint", id: "race-status" });
  const ctx = canvas.getContext("2d");
  let race, last = 0, frame = 0, recorder = null;

  const draw = (t) => { scrub.value = t; drawFrame(ctx, race, t); };
  const stop = () => { cancelAnimationFrame(frame); frame = 0; play.textContent = "▶ Play"; };
  const run = (from, onEnd) => {
    stop();
    play.textContent = "❚❚ Pause";
    const sec1 = secPerStep(race.labels.length);
    const t0 = performance.now() - from * sec1 * 1000;
    const tick = (now) => {
      if (!canvas.isConnected || !canvas.closest("dialog")?.open) { stop(); recorder?.cancel(); return; }
      const sec = Math.max(0, now - t0) / 1000;
      draw(Math.min(last, sec / sec1));
      if (sec < last * sec1 + (onEnd ? HOLD_SEC : 0)) frame = requestAnimationFrame(tick);
      else { stop(); onEnd?.(); }
    };
    frame = requestAnimationFrame(tick);
  };

  play.onclick = () => (frame ? stop() : run(Number(scrub.value) >= last ? 0 : Number(scrub.value)));
  scrub.oninput = () => { stop(); draw(Number(scrub.value)); };

  const type = ["video/mp4;codecs=avc1.640028", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((m) => window.MediaRecorder?.isTypeSupported(m));
  const canRecord = !!(type && canvas.captureStream);
  record.hidden = !canRecord;
  record.onclick = () => {
    const all = [...controls, play, record, scrub];
    const busy = (on) => all.forEach((c) => (c.disabled = on));
    const chunks = [];
    const stream = canvas.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8e6 });
    let cancelled = false;
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      stream.getTracks().forEach((tr) => tr.stop());
      recorder = null;
      busy(false);
      if (cancelled) return;
      const name = `${race.name}.${type.startsWith("video/mp4") ? "mp4" : "webm"}`;
      el("a", { href: URL.createObjectURL(new Blob(chunks, { type })), download: name }).click();
      status.textContent = `Saved ${name}`;
    };
    recorder = { cancel: () => { cancelled = true; if (rec.state !== "inactive") rec.stop(); } };
    busy(true);
    status.textContent = `Recording about ${Math.round(last * secPerStep(race.labels.length) + HOLD_SEC)} seconds. Keep this tab visible.`;
    draw(0);
    rec.start();
    run(0, () => rec.stop());
  };

  const show = (next, emptyMessage = "Not enough data over time to animate.") => {
    stop();
    race = next;
    const empty = !race.series.length || race.labels.length < 2;
    play.disabled = record.disabled = scrub.disabled = empty;
    status.textContent = empty ? emptyMessage : canRecord ? "" : "This browser cannot record video; playback still works.";
    canvas.ariaLabel = `${race.title}. ` + race.series.map((s) => {
      const i = s.values.findLastIndex((v) => v !== null);
      return `${s.name} ${fmt(s.values[i], race.format)} in ${race.labels[i]}`;
    }).join(", ");
    if (empty) { ctx.clearRect(0, 0, W, H); return; }
    last = race.labels.length - 1;
    scrub.max = last;
    draw(last);
  };

  return { show, stop, parts: [canvas, el("div", { className: "frow race-bar" }, play, scrub, record), status] };
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Fiscal years / quarters at either end of a fact table that it only partly covers. */
async function partialPeriods(db, catalog, fact, time) {
  if (time === "period") return [];
  const table = catalog.facts[fact].table;
  const { rows } = await db.query(`SELECT p.fy AS fy, p.quarter AS quarter, p.fy_month_num AS m FROM dim_period p WHERE p.period_key IN ((SELECT min(period_key) FROM ${table}), (SELECT max(period_key) FROM ${table})) ORDER BY p.period_key`);
  const quarterly = fact.endsWith("_quarterly");                // one row per quarter, keyed by one of its months
  if (time === "quarter") return quarterly || rows.at(-1).m % 3 === 0 ? [] : [rows.at(-1).quarter];
  const [first, last] = [rows[0], rows.at(-1)];
  const out = [];
  if (Math.ceil(first.m / (quarterly ? 3 : 1)) > 1) out.push(first.fy);
  if (quarterly ? last.m < 10 : last.m < 12) out.push(last.fy);
  return out;
}

/** Video of a dashboard chart. `rows` are the chart's own query result, so filters apply; `filters` are named in the video. */
export async function chartVideoPanel({ db, catalog, spec, rows, title, filters }) {
  const time = spec.dimensions.find((d) => TIME_DIMS.includes(d));
  const partial = await partialPeriods(db, catalog, spec.fact, time);
  const measureSel = el("select", { id: "race-measure", ariaLabel: "Measure" }, ...spec.measures.map((m) => el("option", { value: m, textContent: catalog.measures[m].label })));
  measureSel.hidden = spec.measures.length < 2;
  const view = player([measureSel]);
  const load = () => {
    const M = catalog.measures[measureSel.value];
    const { labels, series, hidden } = chartSeries(spec, rows, measureSel.value, partial);
    if (series.length === 1 && !series[0].name) series[0].name = M.label;
    const dropped = partial.filter((p) => rows.some((r) => String(r[time]) === p));
    const notes = [
      dropped.length && `Incomplete ${dropped.join(", ")} left out.`,
      hidden && `Top ${series.length} shown.`,
      series.some((s) => s.values.includes(null)) && "Breaks in a line mean no data.",
    ].filter(Boolean);
    view.show({
      title, labels, series, format: M.format, zero: M.additive, note: notes.join(" "), name: slug(title),
      subtitle: [`${M.label}, ${labels[0]} to ${labels.at(-1)}`, ...filters].join(" · "),
    });
  };
  measureSel.onchange = load;
  load();
  return el("div", { className: "race" }, el("div", { className: "frow" }, measureSel), ...view.parts);
}

/** The city race: pick a city, compare its partner states or cities year by year. */
export async function racePanel(db) {
  const { years, note } = await loadYears(db);
  const cities = (await db.query("SELECT o.city AS city FROM fact_route_monthly f JOIN dim_place o ON f.origin_key = o.place_key GROUP BY 1 ORDER BY SUM(f.pax) DESC")).rows.map((r) => r.city);
  const citySel = el("select", { id: "race-city", ariaLabel: "City" }, ...[...cities].sort().map((c) => el("option", { value: c, textContent: c, selected: c === "Bengaluru" })));
  const groupSel = el("select", { id: "race-group", ariaLabel: "Compare by" }, el("option", { value: "state", textContent: "by state" }), el("option", { value: "city", textContent: "by city" }));
  const topSel = el("select", { id: "race-top", ariaLabel: "Number of lines" }, ...[5, 8, 10, 12].map((n) => el("option", { value: n, textContent: `top ${n}`, selected: n === 8 })));
  const view = player([citySel, groupSel, topSel]);
  let load = 0;

  const refresh = async () => {
    view.stop();
    const mine = ++load, city = citySel.value, groupBy = groupSel.value;
    const { rows } = await db.query(raceSql(city));
    if (mine !== load) return;
    view.show({
      title: `Who's flying to ${city}?`,
      subtitle: `Yearly air passengers between ${city} and each ${groupBy}, ${years[0]}–${years.at(-1)}`,
      labels: years.map(String), series: buildSeries(rows, years, groupBy, Number(topSel.value)),
      format: "compact", zero: true, note, name: `flights-${slug(city)}-${years[0]}-${years.at(-1)}`,
    }, `No flights recorded for ${city} in ${years[0]}–${years.at(-1)}.`);
  };
  citySel.onchange = groupSel.onchange = topSel.onchange = refresh;

  await refresh();
  return el("div", { className: "race" }, el("div", { className: "frow" }, citySel, groupSel, topSel), ...view.parts);
}
