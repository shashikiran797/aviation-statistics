// "What's new": what changed in one month, worked out from the data.
import { fmt, fmtFull } from "./format.js";
import { monthChanges, records, monthName, pct, shift } from "./facts.js";
import { el, tile, section, rankList, lookLink, changeTag, copyText, copyLink, path } from "./pages.js";

/** Jet Airways' Apr-Dec 2015 file is missing at DGCA (see known_issues). */
export function sourceGap(catalog) {
  const g = (catalog.known_issues || []).find((i) => i.id === "jet_airways_2015");
  return g ? { airline: "Jet Airways", from: Number(g.from.replace("-", "")), to: Number(g.to.replace("-", "")) } : null;
}
const signed = (v) => `${v < 0 ? "−" : "+"}${fmt(Math.abs(v))}`;

/** The numbers behind the page for month k; null parts were not published. */
export function digest(F, k, gap = null) {
  const y = shift(k, -12), has = { air: F.published.airlines.has(k), routes: F.published.routes.has(k) };
  const total = (m) => ({ value: m.get(k) || 0, change: m.get(y) > 0 ? (m.get(k) || 0) / m.get(y) - 1 : null });
  const holes = gap && [k, y].some((m) => m >= gap.from && m <= gap.to);   // an airline missing at the source: its rows and the sums cannot be compared
  const out = { month: k, has, gap: holes ? gap : null };
  if (has.air) {
    const dom = F.nationalAir.Domestic, all = (map) => [...map].map(([name, s]) => ({ name, value: s.get(k) || 0, before: s.get(y) || 0 })).filter((r) => r.value || r.before);
    out.domestic = total(dom);
    out.international = total(F.nationalAir.International);
    if (holes) out.international.change = null;
    out.airlines = all(F.domestic).map((r) => ({ ...r, change: holes && r.name === gap.airline ? NaN : r.before ? r.value / r.before - 1 : null, share: (100 * r.value) / (dom.get(k) || 1), shareBefore: dom.get(y) ? (100 * r.before) / dom.get(y) : null })).sort((a, b) => b.value - a.value);
    out.airlineRecords = records(F.airline, k);
  }
  if (has.routes) {
    out.routes = monthChanges(F.routes, k, F.published.routes);
    out.cities = monthChanges(F.cities, k, F.published.routes);
    out.cityRecords = records(F.cities, k);
    out.routeRecords = records(F.routes, k);
  }
  return out;
}

/** Plain sentences, also used for "Copy summary". */
export function sentences(d) {
  const out = [], m = monthName(d.month);
  const than = (c) => (c === null ? "" : `, ${Math.abs(c) < 0.0005 ? "the same as" : `${pct(Math.abs(c)).replace("+", "")} ${c > 0 ? "more" : "fewer"} than`} a year earlier`);
  if (d.has.air) {
    out.push(`Indian airlines carried ${fmt(d.domestic.value)} domestic passengers in ${m}${than(d.domestic.change)}.`);
    if (d.international.value) out.push(`They carried ${fmt(d.international.value)} international passengers${than(d.international.change)}.`);
    const moved = d.airlines.filter((a) => a.shareBefore !== null && a.name !== d.gap?.airline).map((a) => ({ ...a, pts: a.share - a.shareBefore })).sort((a, b) => b.pts - a.pts);
    const [win, lose] = [moved[0], moved.at(-1)];
    if (win?.pts > 0.05) out.push(`${win.name} gained the most domestic market share (${win.shareBefore.toFixed(1)}% to ${win.share.toFixed(1)}%)${lose.pts < -0.05 ? `; ${lose.name} lost the most (${lose.shareBefore.toFixed(1)}% to ${lose.share.toFixed(1)}%)` : ""}.`);
  }
  if (d.has.routes) {
    const [c] = d.cities.up, [x] = d.cities.down;
    if (c) out.push(`${c.name} added the most passengers of any city (${signed(c.diff)}, ${pct(c.change)})${x ? `; ${x.name} lost the most (${signed(x.diff)}, ${pct(x.change)})` : ""}.`);
    const { started, stopped } = d.routes;
    if (started.length) out.push(started.length > 1 ? `${started.length} routes started or came back, the largest being ${started[0].name}.` : `One route started or came back: ${started[0].name}.`);
    if (stopped.length) out.push(stopped.length > 1 ? `${stopped.length} routes stopped, the largest being ${stopped[0].name}.` : `One route stopped: ${stopped[0].name}.`);
    if (d.cityRecords.length) out.push(`${d.cityRecords.length > 3 ? `${d.cityRecords.slice(0, 3).map((r) => r.name).join(", ")} and ${d.cityRecords.length - 3} more ${d.cityRecords.length === 4 ? "city" : "cities"}` : d.cityRecords.map((r) => r.name).join(", ").replace(/, ([^,]*)$/, " and $1")} had ${d.cityRecords.length > 1 ? "their" : "its"} busiest month on record.`);
  }
  return out;
}

function points(a) {                                                     // market share, in percentage points
  if (a.shareBefore === null || Number.isNaN(a.change)) return "–";
  const d = (a.share - a.shareBefore).toFixed(1);
  return Number(d) === 0 ? "0.0 pts" : `${d.replace("-", "−").replace(/^(?=\d)/, "+")} pts`;
}

function movers(rows, kind) {
  return el("div", { className: "tbl-wrap" }, el("table", { className: "t" }, el("thead", {}, el("tr", {}, ...["", "Passengers", "Change", ""].map((h) => el("th", { textContent: h })))),
    el("tbody", {}, ...rows.map((r) => el("tr", {}, el("td", {}, lookLink(kind, r.name)), el("td", { textContent: fmtFull(r.value), title: `${fmtFull(r.before)} a year earlier` }), el("td", { textContent: signed(r.diff), title: fmtFull(r.diff) }), el("td", {}, changeTag(r.change)))))));
}
const listed = (rows, kind, note, empty) => (rows.length ? el("ul", { className: "plain" }, ...rows.map((r) => el("li", {}, lookLink(kind, r.name), el("span", { className: "hint", textContent: ` ${note(r)}` })))) : el("p", { className: "empty", textContent: empty }));
const more = (rows, n, draw) => {                                        // long lists: the first n, then everything on request
  const box = el("div", {}, draw(rows.slice(0, n)));
  if (rows.length > n) { const b = el("button", { className: "ghost", textContent: `Show all ${rows.length}` }); b.onclick = () => box.replaceChildren(draw(rows)); box.append(b); }
  return box;
};

export async function changesPage(ctx, host, [arg]) {
  const F = await ctx.facts();
  const months = [...new Set([...F.published.airlines, ...F.published.routes])].filter((k) => k >= 201504).sort((a, b) => b - a);
  const both = months.find((k) => F.published.airlines.has(k) && F.published.routes.has(k));
  const k = months.includes(Number(arg)) ? Number(arg) : both;
  const d = digest(F, k, sourceGap(ctx.catalog)), lines = sentences(d), y = monthName(shift(k, -12));
  const sel = el("select", { id: "chg-month", ariaLabel: "Month" }, ...months.map((m) => el("option", { value: m, textContent: monthName(m) })));
  sel.value = k;
  sel.onchange = () => ctx.go(path("new", sel.value));
  const step = (n, text, name) => { const i = months.indexOf(k) - n; const b = el("button", { textContent: text, title: name, ariaLabel: name, disabled: !months[i] }); b.onclick = () => ctx.go(path("new", months[i])); return b; };
  const copy = el("button", { textContent: "Copy summary" });
  copy.onclick = () => copyText(`India aviation, ${monthName(k)}\n${lines.map((l) => `• ${l}`).join("\n")}\nSource: DGCA. ${location.href}`, copy);
  host.append(el("div", { className: "page-head" }, el("div", {}, el("h2", { textContent: `What changed in ${monthName(k)}` }), el("p", { className: "hint", textContent: `Compared with ${y}, worked out from DGCA's figures. Recent months are provisional.` })),
    el("div", { className: "frow" }, step(-1, "‹", "Earlier month"), sel, step(1, "›", "Later month"), copy, copyLink())));
  if (!arg && months[0] > k) host.append(el("p", { className: "hint" }, "Airline figures are already out for ", el("a", { href: path("new", months[0]), textContent: monthName(months[0]) }), "; city and route figures arrive later."));
  host.append(el("ul", { className: "headline" }, ...lines.map((l) => el("li", { textContent: l }))));
  if (d.gap) host.append(el("p", { className: "hint", textContent: `${d.gap.airline}'s figures for ${monthName(d.gap.from)} to ${monthName(d.gap.to)} are missing at DGCA. The domestic total uses the complete city-pair tables; the airline's own change cannot be shown.` }));
  const cards = [];
  if (d.has.air) {
    const row = (a) => el("tr", {}, el("td", {}, lookLink("airline", a.name)), el("td", { textContent: fmtFull(a.value) }), el("td", {}, changeTag(a.change)), el("td", { textContent: a.share > 0 && a.share < 0.1 ? "under 0.1%" : `${a.share.toFixed(1)}%` }), el("td", { textContent: points(a) }));
    const card = section("Airlines, domestic", `Passengers in ${monthName(k)}, change on ${y}, and market share`, el("div", { className: "tbl-wrap" }, el("table", { className: "t", id: "chg-airlines" }, el("thead", {}, el("tr", {}, ...["Airline", "Passengers", "Change", "Share", "Share change"].map((h) => el("th", { textContent: h })))), el("tbody", {}, ...d.airlines.map(row)))));
    card.classList.add("w-12");
    cards.push(card);
  }
  if (d.has.routes) {
    if (d.cities.comparable) {
      const pair = (what, kind, c) => [section(`${what}: biggest gains`, `Change in passengers on ${y}`, movers(c.up.slice(0, 8), kind)), section(`${what}: biggest losses`, `Change in passengers on ${y}`, movers(c.down.slice(0, 8), kind))];
      cards.push(...pair("Cities", "city", d.cities), ...pair("Routes", "route", d.routes));
    } else cards.push(section("Gains and losses", "", el("p", { className: "empty", textContent: `DGCA published no city or route figures for ${y}, so there is nothing to compare ${monthName(k)} with.` })));
    const { started, stopped } = d.routes;
    cards.push(section("Routes that started", "At least 500 passengers, and none in the 12 months before", more(started, 10, (r) => listed(r, "route", (x) => `${fmtFull(x.value)} passengers, ${x.last ? `last served ${monthName(x.last)}` : "never seen before in these records"}`, "None this month."))),
      section("Routes that stopped", "No passengers, after at least 500 the month before. Some are seasonal and will return", more(stopped, 10, (r) => listed(r, "route", (x) => `${fmtFull(x.value)} passengers in ${monthName(x.last)}`, "None this month."))),
      section("Busiest month ever: cities", "Beat every earlier month since April 2015", more(d.cityRecords, 10, (r) => listed(r, "city", (x) => `${fmtFull(x.value)} passengers, was ${fmtFull(x.before.value)} in ${monthName(x.before.month)}`, "No city set a record this month."))),
      section("Busiest month ever: routes", "Beat every earlier month since April 2015", more(d.routeRecords, 10, (r) => listed(r, "route", (x) => `${fmtFull(x.value)} passengers, was ${fmtFull(x.before.value)} in ${monthName(x.before.month)}`, "No route set a record this month."))));
  } else cards.push(section("Cities and routes", "", el("p", { className: "empty", textContent: `DGCA has not published city and route figures for ${monthName(k)}.` })));
  host.append(el("div", { className: "grid" }, ...cards));
  return `What changed in ${monthName(k)}`;
}
