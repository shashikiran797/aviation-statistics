// Videos: an animated line chart drawn on a canvas, so the same frames can be previewed and recorded with MediaRecorder
// (nothing leaves the browser). Used for any dashboard chart over time.
//
// A "race" is { title, subtitle, labels[], series: [{name, values[] (null = no data)}], format, zero, note, name }.
import { fmt, monthLabel, toDate } from "./format.js";

const SIZES = { vertical: [1080, 1920], horizontal: [1920, 1080] };
const SPEEDS = [0.25, 0.5, 1, 2];
const HOLD_SEC = 2.5, MAX_SERIES = 8;
/** Yearly data moves slowly enough to read; long monthly series are compressed to about 18 seconds. */
const secPerStep = (n) => Math.min(1.7, 18 / Math.max(1, n - 1));
// The video follows the app's light/dark theme; line colours are darker on the light background so they stay readable.
const THEMES = {
  dark: {
    bg: ["#1d2044", "#0d101f"], title: "#f4f5fb", sub: "#9da3c0", axis: "#8b91ae", note: "#6f7591", value: "#fff", ring: "#fff",
    watermark: "rgba(255,255,255,0.34)", grid: "rgba(255,255,255,0.09)",
    lines: ["#f5a94d", "#6aa8f0", "#4ecb93", "#f07470", "#c59bf5", "#e6d35a", "#45d0dc", "#f28cc0", "#b8bfcc", "#a6d65c", "#d99a6c", "#8f8cf0"],
  },
  light: {
    bg: ["#ffffff", "#eef0f7"], title: "#12142b", sub: "#4d5270", axis: "#5f6480", note: "#6f7591", value: "#12142b", ring: "#fff",
    watermark: "rgba(18,20,43,0.26)", grid: "rgba(18,20,43,0.12)",
    lines: ["#c96a00", "#2368c4", "#0f8a5a", "#cf3b3a", "#7b49c4", "#8a7500", "#007f8c", "#c23d83", "#5d6678", "#4f7f12", "#96572b", "#4a46b8"],
  },
};
const currentTheme = () => THEMES[getComputedStyle(document.documentElement).colorScheme === "dark" ? "dark" : "light"];
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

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

export function niceStep(max) {
  const raw = max / 4, mag = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
}

/** Value range of the y axis. `zero` anchors it at 0, but it still reaches down to losses so no line leaves the plot. */
export function yRange(seen, zero) {
  const hi = Math.max(...seen, 0), lo = !seen.length ? 0 : zero ? Math.min(...seen, 0) : Math.min(...seen);
  const pad = (hi - lo) * 0.06 || 1;
  return [zero && lo === 0 ? 0 : lo - pad, hi + pad];
}

export function wrap(ctx, text, maxWidth) {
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
  const { width: W, height: H } = ctx.canvas;
  const wide = W > H;                                               // horizontal: less room for the heading, more for time
  const series = race.series.map((s, i) => ({ ...s, color: theme.lines[i % theme.lines.length] }));
  const bg = ctx.createRadialGradient(W / 2, 200, 50, W / 2, 200, 1400);
  bg.addColorStop(0, theme.bg[0]);
  bg.addColorStop(1, theme.bg[1]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";

  const text = (s, x, y, size, color, weight = 400, maxW) => { ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.fillText(s, x, y, maxW); };
  const size = wide ? 60 : title.length > 40 ? 66 : 84;
  ctx.font = `800 ${size}px ${FONT}`;
  let y = wide ? 100 : 170;
  const headW = W - (wide ? 620 : 140);                             // horizontal: the running date sits right of the heading
  for (const line of wrap(ctx, title, headW)) { text(line, 70, y, size, theme.title, 800); y += size + 10; }
  ctx.font = `400 38px ${FONT}`;
  y -= 20;
  for (const line of wrap(ctx, subtitle, headW)) { text(line, 70, y, 38, theme.sub); y += 52; }

  ctx.font = `700 32px ${FONT}`;
  const names = Math.max(...series.map((s) => ctx.measureText(s.name).width));
  const left = 170, right = W - Math.max(240, Math.min(names + 80, 420)), top = y + (wide ? 40 : 200), bottom = H - (wide ? 160 : 190);
  const span = Math.max(1, t);                                     // the x axis stretches as time is revealed
  const shown = Math.floor(t + 1e-6);
  const now = series.map((s) => valueAt(s.values, t));
  const seen = [...series.flatMap((s) => s.values.slice(0, shown + 1)), ...now].filter((v) => v !== null);
  const [ymin, ymax] = yRange(seen, zero);
  const X = (i) => left + (i / span) * (right - left);
  const Y = (v) => bottom - ((v - ymin) / (ymax - ymin)) * (bottom - top);

  ctx.textAlign = "right";
  // the running date has its own place, so it never crosses the lines
  const date = labels[Math.min(labels.length - 1, Math.round(t))];
  if (wide) text(date, W - 70, 130, 120, theme.watermark, 800, 520);
  else { ctx.textAlign = "left"; text(date, 66, top - 60, 130, theme.watermark, 800, W - 140); ctx.textAlign = "right"; }
  const step = niceStep(ymax - ymin);
  ctx.strokeStyle = theme.grid;
  ctx.lineWidth = 2;
  for (let v = Math.ceil(ymin / step) * step; v <= ymax; v += step) {
    ctx.beginPath(); ctx.moveTo(left, Y(v)); ctx.lineTo(right, Y(v)); ctx.stroke();
    text(fmt(v || 0, format), left - 22, Y(v) + 11, 30, theme.axis);
  }
  ctx.textAlign = "center";
  ctx.font = `400 30px ${FONT}`;
  const labelW = Math.max(...labels.map((l) => ctx.measureText(l).width)) + 36;
  const every = Math.ceil((span + 1) / Math.max(1, Math.min(wide ? 10 : 5, Math.floor((right - left) / labelW))));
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

  text("Source: DGCA India air transport statistics", 70, H - (wide ? 58 : 78), 28, theme.axis);
  if (note) text(note, 70, H - (wide ? 22 : 38), 24, theme.note, 400, W - 140);
}

const TIME_DIMS = ["period", "fy", "quarter"];

/** Charts that can play as a video: measures over a timeline, optionally split by one other dimension. */
export function canAnimate(spec) {
  const dims = spec.dimensions || [];
  return spec.viz !== "table" && !!spec.measures?.length && dims.length <= 2 && !dims.includes("month") && dims.some((d) => TIME_DIMS.includes(d));
}

export const monthsBetween = (a, b) => {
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
  const labels = keys.map((k) => (time === "period" ? monthLabel(k) : k));
  if (split && spec.top?.dim === split) {
    // "Top N" follows the clock: at each step only the N leaders at that moment have a value, so the cast changes as time passes.
    const by = spec.top.measure in (kept[0] || {}) ? spec.top.measure : measure, n = parseInt(spec.top.n, 10);
    const rank = new Map();
    for (const r of kept) { const k = at.get(key(r)); if (!rank.has(k)) rank.set(k, []); rank.get(k).push([String(r[split]), r[by] ?? -Infinity]); }
    const lead = keys.map((_, k) => new Set((rank.get(k) || []).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n).map((e) => e[0])));
    const series = [...bySeries].map(([name, values]) => ({ name, values: values.map((v, k) => (lead[k].has(name) ? v : null)) }))
      .filter((s) => s.values.some((v) => v !== null))
      .sort((a, b) => total(b.values) - total(a.values)).slice(0, MAX_SERIES + 4);
    return { labels, series, hidden: 0, following: n };
  }
  const series = [...bySeries].map(([name, values]) => ({ name, values }))
    .sort((a, b) => total(b.values) - total(a.values))                       // same ranking as the dashboard legend
    .slice(0, MAX_SERIES);
  return { labels, series, hidden: bySeries.size - series.length };
}

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

const ICONS = {
  play: '<path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8a.8.8 0 0 0-1.2.7z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="3.5"/>',
  save: '<path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19.5h14"/>',
  vertical: '<rect x="7" y="3" width="10" height="18" rx="2.5"/>',
  horizontal: '<rect x="3" y="7" width="18" height="10" rx="2.5"/>',
};
const icon = (name) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

/** Preview canvas with play, scrub and download. `show(race)` loads a chart; `controls` are disabled while recording. */
function player(controls = []) {
  const play = el("button", { type: "button", id: "race-play" });
  const record = el("button", { id: "race-record", type: "button", className: "primary", innerHTML: `${icon("save")}Download` });
  record.title = "Download this video";
  const clock = el("output", { className: "race-clock" });
  const scrub = el("input", { id: "race-scrub", type: "range", min: 0, step: 0.01, ariaLabel: "Time" });
  const canvas = el("canvas", { id: "race-canvas", width: SIZES.vertical[0], height: SIZES.vertical[1] });
  canvas.setAttribute("role", "img");
  const status = el("p", { className: "hint", id: "race-status" });
  const ctx = canvas.getContext("2d");
  let race, last = 0, frame = 0, recorder = null, speed = 1;
  const stepSec = () => secPerStep(race.labels.length) / speed;
  const speedBtns = SPEEDS.map((v) => el("button", { type: "button", textContent: `${v}×`, ariaPressed: String(v === speed) }));
  const orient = el("button", { type: "button", id: "race-orient" });
  const orientLabel = () => (orient.innerHTML = canvas.width > canvas.height ? `${icon("horizontal")}<span>Horizontal</span>` : `${icon("vertical")}<span>Vertical</span>`);
  orient.ariaLabel = orient.title = "Switch between vertical and horizontal video";
  orientLabel();
  const speedGroup = el("span", { className: "race-speed", role: "group", ariaLabel: "Playback speed" }, ...speedBtns);

  const playing = (on) => { play.innerHTML = icon(on ? "pause" : "play"); play.ariaLabel = play.title = on ? "Pause" : "Play"; };
  playing(false);
  const draw = (t) => {
    scrub.value = t;
    scrub.style.setProperty("--done", `${last ? (t / last) * 100 : 0}%`);
    clock.textContent = scrub.ariaValueText = race.labels[Math.round(t)];
    drawFrame(ctx, race, t);
  };
  const stop = () => { cancelAnimationFrame(frame); frame = 0; playing(false); };
  const run = (from, onEnd) => {
    stop();
    playing(true);
    const sec1 = stepSec();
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

  speedBtns.forEach((b, i) => (b.onclick = () => {
    speed = SPEEDS[i];
    speedBtns.forEach((x) => (x.ariaPressed = String(x === b)));
    if (frame) run(Number(scrub.value));                       // carry on from here at the new speed
  }));
  orient.onclick = () => {
    const wide = canvas.width > canvas.height;
    [canvas.width, canvas.height] = SIZES[wide ? "vertical" : "horizontal"];
    canvas.classList.toggle("wide", !wide);
    orientLabel();
    if (!scrub.disabled) drawFrame(ctx, race, Number(scrub.value));
  };
  play.onclick = () => (frame ? stop() : run(Number(scrub.value) >= last ? 0 : Number(scrub.value)));
  canvas.onclick = () => play.click();                         // a disabled button ignores this, so recording is safe
  scrub.oninput = () => { stop(); draw(Number(scrub.value)); };

  const type = ["video/mp4;codecs=avc1.640028", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((m) => window.MediaRecorder?.isTypeSupported(m));
  const canRecord = !!(type && canvas.captureStream);
  record.hidden = !canRecord;
  record.onclick = () => {
    const all = [...controls, ...speedBtns, orient, play, record, scrub];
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
    status.textContent = `Recording about ${Math.round(last * stepSec() + HOLD_SEC)} seconds. Keep this tab visible.`;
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
    if (empty) { clock.textContent = ""; ctx.clearRect(0, 0, canvas.width, canvas.height); return; }
    last = race.labels.length - 1;
    scrub.max = last;
    draw(last);
  };

  const bar = el("div", { className: "race-bar" }, play, scrub, clock, el("i", { className: "race-break" }), ...controls, speedGroup, orient, record);
  return { show, parts: [canvas, bar, status] };
}

export const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Fiscal years / quarters at either end of a fact table that it only partly covers. */
async function partialPeriods(db, catalog, fact, time) {
  if (time === "period" || fact.endsWith("_yearly")) return [];   // yearly tables hold whole fiscal years only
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
    const { labels, series, hidden, following } = chartSeries(spec, rows, measureSel.value, partial);
    if (series.length === 1 && !series[0].name) series[0].name = M.label;
    const dropped = partial.filter((p) => rows.some((r) => String(r[time]) === p));
    const notes = [
      dropped.length && `Incomplete ${dropped.join(", ")} left out.`,
      hidden && `Top ${series.length} shown.`,
      following && `Each line shows the top ${following} at that time.`,
      !following && series.some((s) => s.values.includes(null)) && "Breaks in a line mean no data.",
    ].filter(Boolean);
    view.show({
      title, labels, series, format: M.format, zero: M.additive, note: notes.join(" "), name: slug(title),
      subtitle: [`${M.label}, ${labels[0]} to ${labels.at(-1)}`, ...filters].join(" · "),
    });
  };
  measureSel.onchange = load;
  load();
  return el("div", { className: "race" }, ...view.parts);
}
