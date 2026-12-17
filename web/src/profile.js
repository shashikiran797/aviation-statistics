// "Look up": one page per city, route and airline.
import { fmt, fmtFull } from "./format.js";
import { compileSpec } from "./spec.js";
import { lastYear, ranking, peak, seasonality, monthlyRows, monthName, monthDate, calendarMonth, shift, routeEnds, routeName, monthsFrom, yearlyAverage, firstServed as firstOf, lastServed as lastOf } from "./facts.js";
import { newsCard } from "./news.js";
import { el, tile, section, rankList, chartCard, lookLink, searchBox, changeTag, copyLink, path, KINDS } from "./pages.js";

/** Everything that has a page, busiest first within each kind; cities before airlines before routes. */
export function directory(F) {
  const by = (kind, map, k, pub) => [...map].map(([name, s]) => ({ kind, name, value: lastYear(s, k, pub).total })).sort((a, b) => b.value - a.value || (a.name < b.name ? -1 : 1));
  return [...by("city", F.cities, F.span.routes.last, F.published.routes), ...by("airline", F.airline, F.span.airlines.last, F.published.airlines),
    ...by("carrier", F.foreign, F.span.foreign.last, F.published.foreign), ...by("route", F.routes, F.span.routes.last, F.published.routes)];
}
export function sourceOf(F, kind) {
  return kind === "city" ? { map: F.cities, published: F.published.routes, last: F.span.routes.last, total: F.national }
    : kind === "route" ? { map: F.routes, published: F.published.routes, last: F.span.routes.last, total: F.national }
      : kind === "airline" ? { map: F.airline, published: F.published.airlines, last: F.span.airlines.last, total: null }
        : { map: F.foreign, published: F.published.foreign, last: F.span.foreign.last, total: null };
}

/** One row of the yearly business figures (fleet, staff, money) for an airline, or null. */
export async function business(ctx, airline) {
  if (!ctx.catalog.facts.airline_yearly) return [];
  const f = ctx.catalog.facts.airline_yearly;
  return ctx.query(compileSpec(ctx.catalog, { fact: "airline_yearly", dimensions: ["fy"], measures: f.measures, filters: [{ dim: "airline", op: "in", values: [airline] }] }));
}

/** Headline figures, used by both the page and the comparison. `better`: "high", or null when neither side is "better". */
export async function summary(ctx, kind, name) {
  const F = await ctx.facts();
  const { map, published, last, total } = sourceOf(F, kind);
  const series = map.get(name);
  if (!series) return null;
  const year = lastYear(series, last, published), ranks = ranking(map, last, published), pos = ranks.findIndex((r) => r.name === name);
  const best = peak(series), season = seasonality(series, last, published);
  const lastServed = lastOf(series), firstServed = firstOf(series);
  const top = season && season.reduce((a, b) => (b.index > a.index ? b : a));
  const plural = { city: "cities", route: "routes", airline: "Indian airlines", carrier: "foreign airlines" }[kind];
  const metrics = [
    { id: "total", label: "Passengers, last 12 months", value: year.total, text: fmt(year.total), title: fmtFull(year.total), better: "high" },
    { id: "change", label: "Change on the year before", value: year.change, text: null, change: year.change, better: "high" },
    { id: "rank", label: `Rank among ${plural}`, value: pos < 0 ? null : -(pos + 1), text: pos < 0 ? "not flying now" : `#${pos + 1} of ${ranks.length}`, better: "high" },
  ];
  if (total) {
    const share = (100 * year.total) / lastYear(total, last, published).total;
    metrics.push({ id: "share", label: kind === "city" ? "Domestic trips that start or end here" : "Share of domestic passengers", value: share, text: share < 0.1 && share > 0 ? "under 0.1%" : fmt(share, "percent"), better: "high" });
  }
  if (kind === "airline") {
    const dom = F.domestic.get(name), d = dom ? lastYear(dom, last, published).total : 0, share = (100 * d) / lastYear(F.nationalAir.Domestic, last, published).total;
    let rpk = 0, ask = 0;
    for (let i = 0; i < 12; i++) { const s = F.seats.get(name)?.get(shift(last, -i)); rpk += s?.rpk || 0; ask += s?.ask || 0; }
    metrics.push({ id: "share", label: "Domestic market share", value: share, text: fmt(share, "percent"), better: "high" });
    metrics.push({ id: "load", label: "Seats filled (load factor)", value: ask ? (100 * rpk) / ask : null, text: ask && rpk ? fmt((100 * rpk) / ask, "percent") : "–", better: "high" });
  }
  if (kind === "city") {
    const served = [...F.routes].filter(([r, s]) => routeEnds(r).includes(name) && s.get(last) > 0).length;
    metrics.push({ id: "routes", label: `Cities linked in ${monthName(last)}`, value: served, text: String(served), better: "high" });
  }
  metrics.push({ id: "best", label: "Busiest month ever", value: best.value, text: fmt(best.value), note: monthName(best.month), title: fmtFull(best.value), better: "high" });
  if (top) metrics.push({ id: "season", label: "Busiest time of year", value: null, text: calendarMonth(top.month), note: `${top.index.toFixed(0)}% above its average month`, better: null });
  if (kind === "airline") {
    const rows = (await business(ctx, name)).filter((r) => r.aircraft !== null || r.fin_revenue !== null);
    const y = rows.at(-1);
    if (y) {
      const add = (id, label, v, format, better) => v !== null && v !== undefined && metrics.push({ id, label, value: v, text: fmt(v, format), note: `FY ${y.fy}`, title: fmtFull(v), better });
      add("aircraft", "Aircraft", y.aircraft, "number", "high");
      add("staff", "Employees", y.staff, "compact", null);
      add("revenue", "Operating revenue (₹ crore)", y.fin_revenue, "compact", "high");
      add("net", "Net profit or loss (₹ crore)", y.fin_net, "compact", "high");
      add("per_aircraft", "Passengers per aircraft", y.pax_per_aircraft, "compact", "high");
    }
  }
  return { kind, name, metrics, series, published, last, year, lastServed, firstServed, season };
}

const pageHead = (kind, name, sub, ...tools) => el("div", { className: "page-head" }, el("div", {}, el("p", { className: "eyebrow", textContent: KINDS[kind] }), el("h2", { textContent: name }), el("p", { className: "hint" }, ...[].concat(sub))), el("div", { className: "frow" }, ...tools));

function tiles(s) {
  return el("div", { className: "tiles" }, ...s.metrics.map((m) => {
    const t = tile(m.label, m.text ?? "", m.note, m.title);
    if (m.id === "change") t.querySelector(".v").replaceChildren(m.change === null ? "–" : changeTag(m.change));
    t.dataset.metric = m.id;
    return t;
  }));
}

const seasonCard = (ctx, s) => {
  const measures = { season_index: { label: "Above or below an average month", unit: "%", format: "percent", additive: true } };
  return chartCard(ctx, "Time of year", "Average of the last three years: how far each month is above or below an average month", { fact: "route_monthly", dimensions: ["month"], measures: ["season_index"], viz: "bar" },
    [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3].map((m) => ({ month: calendarMonth(m), season_index: s.season[m - 1].index })), { measures });
};

const wide = (card) => { card.classList.add("w-12"); return card; };

async function cityPage(ctx, name) {
  const F = await ctx.facts(), s = await summary(ctx, "city", name);
  if (!s) return null;
  const mine = new Map([...F.routes].filter(([r]) => routeEnds(r).includes(name)));
  const other = (r) => routeEnds(r).find((c) => c !== name);
  const ranks = ranking(mine, s.last, s.published);
  const airports = F.airports.get(name);
  const mapSpec = { fact: "route_monthly", dimensions: ["route"], measures: ["route_pax"], viz: "map3d" };
  const recent = monthsFrom(shift(s.last, -11), s.last);
  const cards = [
    wide(chartCard(ctx, "Domestic passengers by month", "Arriving plus departing", { fact: "route_monthly", dimensions: ["period"], measures: ["route_pax"], viz: "line" }, monthlyRows(s.series, s.published, "route_pax"))),
    section(`Where people fly from ${name}`, `Passengers both ways, last 12 months to ${monthName(s.last)}`, ranks.length ? rankList(ranks.slice(0, 12), { kind: "route", total: s.year.total, text: (r) => other(r.name) }) : el("p", { className: "empty", textContent: "No domestic flights in the last 12 months." })),
  ];
  if (s.season) cards.push(seasonCard(ctx, s));
  const intl = F.abroad.get(name);
  if (intl) {
    const qs = [...F.published.quarters].sort((a, b) => a - b).slice(-4), away = [...intl].map(([city, q]) => ({ name: city, value: qs.reduce((t, k) => t + (q.get(k) || 0), 0) })).filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
    if (away.length) cards.push(section("Direct international traffic", `Passengers both ways, last four quarters published (to ${monthName(shift(qs[3], 2))})`, rankList(away.slice(0, 12), {})));
  }
  const flows = ranks.map((r) => ({ route: r.name, route_pax: recent.reduce((t, k) => t + (F.routes.get(r.name).get(k) || 0), 0) }));
  if (flows.length) cards.push(wide(chartCard(ctx, "On the map", "Last 12 months", mapSpec, flows, { timeline: async () => [...s.published].filter((k) => k >= s.firstServed).flatMap((k) => [...mine].map(([route, m]) => ({ route, period: monthDate(k), route_pax: m.get(k) || 0 }))) })));
  const news = await newsCard(ctx, "city", name).catch(() => null);
  if (news) cards.splice(1, 0, news);
  const sub = [`Domestic traffic, ${monthName(s.firstServed)} to ${monthName(s.lastServed)}.`, airports ? ` Airports: ${airports.join(", ")}.` : ""];
  return { s, sub, cards };
}

async function routePage(ctx, name) {
  const F = await ctx.facts(), s = await summary(ctx, "route", name);
  if (!s) return null;
  const [a, b] = routeEnds(name);
  const rows = await ctx.query(`SELECT o.city AS origin, p.period AS period, SUM(f.pax) AS pax, SUM(f.freight_t) AS freight FROM fact_route_monthly AS f
JOIN dim_place AS o ON f.origin_key = o.place_key JOIN dim_place AS d ON f.dest_key = d.place_key JOIN dim_period AS p ON f.period_key = p.period_key
WHERE (o.city = '${a.replaceAll("'", "''")}' AND d.city = '${b.replaceAll("'", "''")}') OR (o.city = '${b.replaceAll("'", "''")}' AND d.city = '${a.replaceAll("'", "''")}') GROUP BY 1, 2 ORDER BY 2`);
  const perMonth = { route_pax: { label: "Passengers per month, on average", unit: "passengers", format: "compact", additive: true } };
  const byYear = yearlyAverage(s.series, s.published, s.firstServed, s.last).map((y) => ({ fy: y.fy, route_pax: y.value }));
  const cards = [
    wide(chartCard(ctx, "Passengers by month, each direction", "The line breaks where DGCA published no figures", { fact: "route_monthly", dimensions: ["period", "origin"], measures: ["route_pax"], viz: "line" },
      [[a, b], [b, a]].flatMap(([from, to]) => {
        const at = new Map(rows.filter((r) => r.origin === from).map((r) => { const d = new Date(r.period); return [d.getUTCFullYear() * 100 + d.getUTCMonth() + 1, r.pax]; }));
        return monthlyRows(at, s.published, "route_pax", { origin: `From ${from} to ${to}` });
      }))),
    chartCard(ctx, "Average month in each fiscal year", "Both directions. An average, because some years lack a month and the latest is still running", { fact: "route_monthly", dimensions: ["fy"], measures: ["route_pax"], viz: "bar" }, byYear, { measures: perMonth }),
  ];
  if (s.season) cards.push(seasonCard(ctx, s));
  const near = [a, b].map((c) => section(`Other busy routes from ${c}`, "Last 12 months", rankList(ranking(new Map([...F.routes].filter(([r]) => r !== name && routeEnds(r).includes(c))), s.last, s.published).slice(0, 6), { kind: "route", text: (r) => routeEnds(r.name).find((x) => x !== c) })));
  const gone = s.lastServed < s.last ? ` Last served ${monthName(s.lastServed)}.` : "";
  return { s, cards: [...cards, ...near], sub: [`Both directions together. First seen ${monthName(s.firstServed)}${s.firstServed === F.span.routes.first ? " (when the records begin)" : ""}.${gone} Cities: `, lookLink("city", a), " and ", lookLink("city", b), "."] };
}

async function airlinePage(ctx, name) {
  const F = await ctx.facts(), s = await summary(ctx, "airline", name);
  if (!s) return null;
  const pub = F.published.airlines, mine = [{ dim: "airline", op: "in", values: [name] }];
  const rows = [["Domestic", F.domestic], ["International", F.international]].flatMap(([segment, m]) => (m.has(name) ? monthlyRows(m.get(name), pub, "pax", { segment, absent: null }) : []));
  const cards = [wide(chartCard(ctx, "Passengers by month", "Domestic and international", { fact: "airline_monthly", dimensions: ["period", "segment"], measures: ["pax"], viz: "line" }, rows))];
  const dom = F.domestic.get(name);
  if (dom) {
    const measures = { share: { label: "Share of domestic passengers", unit: "%", format: "percent", additive: false } };
    const share = monthlyRows(dom, pub, "share", { absent: null }).map((r) => { const k = r.period.getUTCFullYear() * 100 + r.period.getUTCMonth() + 1, all = F.nationalAir.Domestic.get(k); return { ...r, share: r.share === null || !all ? null : (100 * r.share) / all }; });
    cards.push(chartCard(ctx, "Domestic market share", "Share of all domestic passengers, by month", { fact: "airline_monthly", dimensions: ["period"], measures: ["share"], viz: "line" }, share, { measures }));
  }
  if (s.season) cards.push(seasonCard(ctx, s));
  const extra = async (title, sub, spec) => {
    if (!ctx.catalog.facts[spec.fact]) return;
    const got = (await ctx.query(compileSpec(ctx.catalog, { ...spec, filters: mine }))).filter((r) => spec.measures.some((m) => r[m] !== null));
    if (got.length) cards.push(chartCard(ctx, title, sub, spec, got));
  };
  await extra("Fleet", "Aircraft at the end of each fiscal year, by type", { fact: "fleet_yearly", dimensions: ["fy", "aircraft_type"], measures: ["fleet_aircraft"], viz: "bar" });
  await extra("Staff", "Employees at the end of each fiscal year, by job", { fact: "staff_yearly", dimensions: ["fy", "staff_category"], measures: ["employees"], viz: "bar" });
  await extra("Revenue and expenses", "Operating revenue and expenses, ₹ crore", { fact: "airline_yearly", dimensions: ["fy"], measures: ["fin_revenue", "fin_expense"], viz: "bar" });
  await extra("Profit or loss", "After tax, ₹ crore", { fact: "airline_yearly", dimensions: ["fy"], measures: ["fin_net"], viz: "bar" });
  const news = await newsCard(ctx, "airline", name).catch(() => null);
  if (news) cards.splice(1, 0, news);
  const gone = s.lastServed < s.last ? ` Last passengers ${monthName(s.lastServed)}.` : "";
  return { s, cards, sub: [`Scheduled domestic and international services, ${monthName(s.firstServed)} to ${monthName(s.lastServed)}.${gone}`] };
}

async function carrierPage(ctx, name) {
  const s = await summary(ctx, "carrier", name);
  if (!s) return null;
  const cards = [wide(chartCard(ctx, "Passengers to and from India by month", "Scheduled international services", { fact: "intl_airline_monthly", dimensions: ["period"], measures: ["intl_pax"], viz: "line" }, monthlyRows(s.series, s.published, "intl_pax")))];
  if (s.season) cards.push(seasonCard(ctx, s));
  return { s, cards, sub: [`Flights to and from India only, ${monthName(s.firstServed)} to ${monthName(s.lastServed)}. DGCA publishes no fleet, staff or money figures for foreign airlines.`] };
}

const PAGES = { city: cityPage, route: routePage, airline: airlinePage, carrier: carrierPage };

export async function lookPage(ctx, host, [kind, raw]) {
  const F = await ctx.facts(), items = directory(F);
  const name = kind === "route" && raw?.includes(" – ") ? routeName(...routeEnds(raw)) : raw;
  const search = searchBox(items, (h) => ctx.go(path("look", h.kind, h.name)), { placeholder: "Search a city, airline or route, e.g. Pune or Delhi Goa", label: "Look up a city, airline or route" });
  host.append(el("div", { className: "page-search" }, search));
  if (kind && PAGES[kind]) {
    const p = await PAGES[kind](ctx, name);
    if (p) {
      const compare = el("a", { className: "btn", href: path("compare", kind === "carrier" ? "carrier" : kind, name), textContent: "Compare" });
      host.append(pageHead(kind, name, p.sub, compare, copyLink()), tiles(p.s), el("p", { className: "hint", textContent: `12 months to ${monthName(p.s.last)}${p.s.year.months < 12 ? `, ${12 - p.s.year.months} of them not published` : ""}. The latest months are provisional.` }), el("div", { className: "grid" }, ...p.cards));
      return name;
    }
    host.append(el("p", { className: "error", textContent: `Nothing found for “${raw || ""}”.` }));
  }
  const top = (k, n) => items.filter((i) => i.kind === k && i.value > 0).slice(0, n).map((i) => ({ name: i.name, value: i.value, change: lastYear(sourceOf(F, k).map.get(i.name), sourceOf(F, k).last, sourceOf(F, k).published).change }));
  const list = (title, k, n) => section(title, `Passengers in the 12 months to ${monthName(sourceOf(F, k).last)}, and the change on the year before`, rankList(top(k, n), { kind: k }));
  host.append(el("div", { className: "page-head" }, el("div", {}, el("h2", { textContent: "Look up a city, route or airline" }), el("p", { className: "hint", textContent: `${F.cities.size} cities, ${F.routes.size.toLocaleString("en-US")} routes, ${F.airline.size} Indian airlines and ${F.foreign.size} foreign ones. Each has its own page and link.` }))),
    el("div", { className: "grid" }, list("Busiest cities", "city", 10), list("Busiest routes", "route", 10), list("Indian airlines", "airline", 10), list("Foreign airlines", "carrier", 10)));
  return "Look up";
}
