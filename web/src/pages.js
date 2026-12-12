// Small helpers shared by the pages outside the dashboards. Pages live at #/<page>/<part>/... so every one has its own link.
import { fmt, fmtFull } from "./format.js";
import { pct } from "./facts.js";
import { renderWidget } from "./charts.js";

export const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k !== null && k !== undefined)); return e; };

/** "#/look/route/Delhi – Mumbai" -> ["look", "route", "Delhi – Mumbai"]; null when the address is not a page. */
export function parsePath(hash) {
  if (!hash.startsWith("#/")) return null;
  try { return hash.slice(2).split("/").map(decodeURIComponent); } catch { return null; }
}
export const path = (...parts) => "#/" + parts.map(encodeURIComponent).join("/");
export const KINDS = { city: "City", route: "Route", airline: "Airline", carrier: "Foreign airline" };
export const lookLink = (kind, name, text = name) => el("a", { href: path("look", kind, name), textContent: text });

export function changeTag(change, title = "Change on the same months a year earlier") {
  const s = el("span", { className: `chg ${change > 0.0005 ? "up" : change < -0.0005 ? "down" : ""}`, title });
  s.textContent = change === null || change === undefined ? "new" : `${change > 0.0005 ? "▲ " : change < -0.0005 ? "▼ " : ""}${pct(change)}`;
  if (Number.isNaN(change)) { s.textContent = "–"; s.title = "Not comparable: figures are missing at the source"; }
  else if (change === null || change === undefined) s.title = "No traffic in the same months a year earlier";
  return s;
}

export function tile(label, value, note, title) {
  const t = el("div", { className: "tile" }, el("div", { className: "l", textContent: label }), el("div", { className: "v", textContent: value }));
  if (note) t.append(note instanceof Node ? note : el("div", { className: "n", textContent: note }));
  if (title) t.title = title;
  return t;
}

export function section(title, sub, ...kids) {
  return el("section", { className: "card page-card" }, el("div", { className: "card-head" }, el("div", {}, el("h3", { textContent: title }), sub ? el("p", { textContent: sub }) : null)), el("div", { className: "card-body" }, ...kids));
}

/** Ranked rows with a bar behind the number: [{ name, value, change }] -> links to `kind` pages. */
export function rankList(rows, { kind, total, text = (r) => r.name, className = "" }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const list = el("ol", { className: `rank ${className}` });
  for (const r of rows) {
    const bar = el("i");
    bar.style.width = `${(100 * r.value) / max}%`;
    const row = el("li", {}, el("span", { className: "rank-name" }, kind ? lookLink(kind, r.name, text(r)) : document.createTextNode(text(r))), el("span", { className: "rank-bar" }, bar),
      el("b", { textContent: fmt(r.value), title: `${fmtFull(r.value)} passengers${total ? `, ${fmt((100 * r.value) / total, "percent")} of the total` : ""}` }));
    row.append("change" in r ? changeTag(r.change) : el("span"));
    list.append(row);
  }
  return list;
}

/** One of the dashboards' own charts, in a card. `rows` come from the page's own numbers or from a chart spec. */
export function chartCard(ctx, title, sub, spec, rows, extra = {}) {
  const card = section(title, sub);
  const body = card.querySelector(".card-body");
  const catalog = extra.measures ? { ...ctx.catalog, measures: { ...ctx.catalog.measures, ...extra.measures } } : ctx.catalog;
  // measured after the page is attached: charts need to know how wide they are
  ctx.later(() => renderWidget(body, { spec, rows, cols: [...spec.dimensions, ...spec.measures], catalog, onPick: null, timeline: extra.timeline }));
  return card;
}

export async function copyText(text, button) {
  const was = button.textContent;
  try { await navigator.clipboard.writeText(text); button.textContent = "Copied ✓"; } catch { prompt("Copy this", text); return; }
  setTimeout(() => (button.textContent = was), 1600);
}
export const copyLink = () => {
  const b = el("button", { textContent: "Copy link" });
  b.onclick = () => copyText(location.href, b);
  return b;
};

/** Search box with suggestions. `items`: [{ kind, name, value }], best first. Calls `choose(item)`. */
export function searchBox(items, choose, { placeholder, label, value = "" }) {
  const input = el("input", { type: "search", placeholder, ariaLabel: label, value, autocomplete: "off" });
  const list = el("div", { className: "suggest", hidden: true });
  list.setAttribute("role", "listbox");
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "false");
  let hits = [], on = -1;
  const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const keys = items.map((i) => plain(i.name));
  const show = () => {
    const words = plain(input.value).split(" ").filter(Boolean);
    // names that start with what was typed come first; within that, the busiest
    const found = !words.length ? [] : items.map((it, i) => ({ it, i })).filter(({ i }) => words.every((w) => keys[i].includes(w)));
    const starts = plain(input.value);
    hits = found.sort((a, b) => (keys[b.i] === starts) - (keys[a.i] === starts) || keys[b.i].startsWith(starts) - keys[a.i].startsWith(starts) || a.i - b.i).slice(0, 9).map((f) => f.it);
    on = hits.length ? 0 : -1;
    paint();
  };
  const paint = () => {
    list.replaceChildren(...hits.map((h, i) => {
      const b = el("button", { type: "button", className: i === on ? "on" : "" }, el("span", { textContent: h.name }), el("small", { textContent: KINDS[h.kind] }));
      b.setAttribute("role", "option");
      b.onpointerdown = (e) => { e.preventDefault(); pick(h); };          // before the input loses focus
      return b;
    }));
    if (input.value.trim() && !hits.length) list.append(el("p", { className: "hint", textContent: "Nothing found. Try a city, an airline or two cities." }));
    list.hidden = !input.value.trim();
    input.setAttribute("aria-expanded", String(!list.hidden));
  };
  const pick = (h) => { list.hidden = true; input.value = h.name; choose(h); };
  input.oninput = show;
  input.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (hits.length) { on = (on + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length; paint(); } }
    else if (e.key === "Enter" && hits[on]) { e.preventDefault(); pick(hits[on]); }
    else if (e.key === "Escape") list.hidden = true;
  };
  input.onblur = () => (list.hidden = true);
  return el("div", { className: "search" }, input, list);
}

export function download(blob, name) {
  const a = el("a", { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
