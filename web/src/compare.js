// "Compare": two cities, routes or airlines head to head, with a card to download as an image.
import { monthlyRows, pct, monthName, routeEnds, routeName } from "./facts.js";
import { fmt } from "./format.js";
import { el, section, chartCard, searchBox, copyLink, download, path, lookLink, KINDS } from "./pages.js";
import { directory, summary } from "./profile.js";
import { niceStep } from "./race.js";
import { FONT } from "./camera3d.js";

const DIM = { city: ["route_monthly", "origin_city", "route_pax"], route: ["route_monthly", "route", "route_pax"], airline: ["airline_monthly", "airline", "pax"], carrier: ["intl_airline_monthly", "carrier", "intl_pax"] };
const PLURAL = { city: "Cities", route: "Routes", airline: "Indian airlines", carrier: "Foreign airlines" };
const say = (m) => (!m ? "–" : m.id === "change" ? pct(m.change) : m.text ?? "–") + (m?.note ? ` (${m.note})` : "");

/** Metrics side by side: [{ label, a, b, win: "a" | "b" | null }]. Yearly figures are only compared when they are for the same year. */
export function faceOff(a, b) {
  const ids = [...new Set([...a.metrics, ...b.metrics].map((m) => m.id))];
  return ids.map((id) => {
    const x = a.metrics.find((m) => m.id === id), y = b.metrics.find((m) => m.id === id), m = x || y;
    const yearly = /^FY /.test(x?.note || "") || /^FY /.test(y?.note || "");
    const fair = x && y && m.better === "high" && Number.isFinite(x.value) && Number.isFinite(y.value) && x.value !== y.value && (!yearly || x.note === y.note);
    return { id, label: m.label, a: say(x), b: say(y), win: fair ? (x.value > y.value ? "a" : "b") : null };
  });
}

/** The shareable picture, 1200 x 900. */
export function drawCard(canvas, a, b, rows) {
  const W = (canvas.width = 1200), H = (canvas.height = 900), c = canvas.getContext("2d");
  const css = getComputedStyle(document.documentElement), v = (n) => css.getPropertyValue(n).trim();
  const colors = [v("--series-1"), v("--series-2")], text = v("--text"), soft = v("--text-2"), line = v("--line");
  const write = (s, x, y, size, color, weight = 400, align = "left", max) => { c.font = `${weight} ${size}px ${FONT}`; c.fillStyle = color; c.textAlign = align; c.fillText(s, x, y, max); };
  c.fillStyle = v("--surface"); c.fillRect(0, 0, W, H);
  write(a.name, 60, 92, 46, colors[0], 750, "left", 480);
  write("vs", W / 2, 88, 28, soft, 500, "center");
  write(b.name, W - 60, 92, 46, colors[1], 750, "right", 480);
  const shown = rows.slice(0, 9), step = Math.min(46, 400 / shown.length);
  shown.forEach((r, i) => {
    const y = 152 + i * step;
    c.strokeStyle = line; c.lineWidth = 1; c.beginPath(); c.moveTo(60, y + 13); c.lineTo(W - 60, y + 13); c.stroke();
    write(r.a, 60, y, 24, r.win === "a" ? colors[0] : text, r.win === "a" ? 750 : 500, "left", 330);
    write(r.label, W / 2, y, 20, soft, 400, "center", 440);
    write(r.b, W - 60, y, 24, r.win === "b" ? colors[1] : text, r.win === "b" ? 750 : 500, "right", 330);
  });
  const series = [a, b].map((s) => monthlyRows(s.series, s.published, "v", { absent: s.kind === "airline" ? null : 0 }));
  const all = series.flat(), x0 = Math.min(...all.map((r) => +r.period)), x1 = Math.max(...all.map((r) => +r.period)), top = Math.max(...all.map((r) => r.v || 0)) * 1.05;
  const L = 130, R = W - 60, T = 600, B = 810, X = (t) => L + ((t - x0) / (x1 - x0 || 1)) * (R - L), Y = (n) => B - (n / top) * (B - T);
  const tick = niceStep(top);
  for (let n = 0; n <= top; n += tick) { c.strokeStyle = line; c.beginPath(); c.moveTo(L, Y(n)); c.lineTo(R, Y(n)); c.stroke(); write(fmt(n), L - 12, Y(n) + 6, 18, soft, 400, "right"); }
  for (let y = new Date(x0).getUTCFullYear() + 1; y <= new Date(x1).getUTCFullYear(); y += 2) write(String(y), X(Date.UTC(y, 0, 1)), B + 28, 18, soft, 400, "center");
  write("Passengers by month", L, T - 14, 18, soft, 500);
  series.forEach((rows2, i) => {
    c.strokeStyle = colors[i]; c.lineWidth = 3.5; c.lineJoin = "round"; c.beginPath();
    let pen = false;
    for (const r of rows2) { if (r.v === null) { pen = false; continue; } pen ? c.lineTo(X(+r.period), Y(r.v)) : c.moveTo(X(+r.period), Y(r.v)); pen = true; }
    c.stroke();
  });
  write(`Source: DGCA India. 12 months to ${monthName(a.last)}.`, 60, H - 24, 18, soft);
}

export async function comparePage(ctx, host, [kindArg, rawA, rawB]) {
  const F = await ctx.facts(), all = directory(F);
  const kind = DIM[kindArg] ? kindArg : "airline";
  const items = all.filter((i) => i.kind === kind);
  const clean = (n) => (n && kind === "route" && n.includes(" – ") ? routeName(...routeEnds(n)) : n);
  const known = (n) => items.some((i) => i.name === n);
  const A = known(clean(rawA)) ? clean(rawA) : items[0].name;
  const B = known(clean(rawB)) && clean(rawB) !== A ? clean(rawB) : items.find((i) => i.name !== A).name;
  const go = (x, y, k = kind) => ctx.go(y === undefined ? path("compare", k) : path("compare", k, x, y));
  const kindSel = el("select", { id: "cmp-kind", ariaLabel: "What to compare" }, ...Object.keys(DIM).map((k) => el("option", { value: k, textContent: PLURAL[k] })));
  kindSel.value = kind;
  kindSel.onchange = () => go(undefined, undefined, kindSel.value);
  const box = (label, value, set) => searchBox(items, (h) => set(h.name), { placeholder: `${KINDS[kind]}…`, label, value });
  const save = el("button", { className: "primary", id: "cmp-save", textContent: "⤓ Download image" });
  host.append(el("div", { className: "page-head" }, el("div", {}, el("h2", { textContent: "Compare" }), el("p", { className: "hint", textContent: "Pick two. The better figure in each row is in bold." })), el("div", { className: "frow" }, save, copyLink())),
    el("div", { className: "cmp-pick" }, kindSel, box("First", A, (n) => go(n, n === B ? A : B)), el("span", { textContent: "vs" }), box("Second", B, (n) => go(n === A ? B : A, n))));
  const [a, b] = await Promise.all([summary(ctx, kind, A), summary(ctx, kind, B)]);
  const rows = faceOff(a, b);
  const table = el("table", { className: "face" }, el("thead", {}, el("tr", {}, el("th", {}, lookLink(kind, A)), el("th"), el("th", {}, lookLink(kind, B)))),
    el("tbody", {}, ...rows.map((r) => { const tr = el("tr", {}, el("td", { className: r.win === "a" ? "win" : "", textContent: r.a }), el("th", { textContent: r.label }), el("td", { className: r.win === "b" ? "win" : "", textContent: r.b })); tr.dataset.metric = r.id; return tr; })));
  const card = section(`${A} and ${B}`, `12 months to ${monthName(a.last)}. The latest months are provisional`, table);
  card.classList.add("w-12");
  const [fact, dim, measure] = DIM[kind];
  const lines = [a, b].flatMap((s) => monthlyRows(s.series, s.published, measure, { [dim]: s.name, absent: kind === "airline" ? null : 0 }));
  const chart = chartCard(ctx, "Passengers by month", kind === "city" ? "Domestic, arriving plus departing" : kind === "airline" ? "Domestic and international" : "Both directions", { fact, dimensions: ["period", dim], measures: [measure], viz: "line" }, lines);
  chart.classList.add("w-12");
  host.append(el("div", { className: "grid" }, card, chart));
  save.onclick = () => { const canvas = el("canvas"); drawCard(canvas, a, b, rows); canvas.toBlob((blob) => download(blob, `${A} vs ${B}.png`.replace(/[^\w .–-]+/g, "-"))); };
  return `${A} vs ${B}`;
}
