// Numbers behind the Look up, What's new, Compare and Quiz pages. Pure functions over "series" (Map month -> passengers, months as
// yyyymm), so they can be tested without a browser; `loadFacts` is the only part that queries the database.
//
// A month DGCA never published is not zero traffic: every comparison takes the set of published months and skips the others.

export const shift = (k, n) => { const i = Math.floor(k / 100) * 12 + (k % 100) - 1 + n; return Math.floor(i / 12) * 100 + (i % 12) + 1; };
const SHORT = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export const monthName = (k) => `${SHORT[(k % 100) - 1]} ${Math.floor(k / 100)}`;
export const calendarMonth = (m) => SHORT[m - 1];
export const monthDate = (k) => new Date(Date.UTC(Math.floor(k / 100), (k % 100) - 1, 1));
export const monthsFrom = (a, b) => { const out = []; for (let k = a; k <= b; k = shift(k, 1)) out.push(k); return out; };
export const routeName = (a, b) => (a < b ? `${a} – ${b}` : `${b} – ${a}`);
export const routeEnds = (name) => name.split(" – ");

const at = (series, k) => series?.get(k) || 0;
export function add(map, key, k, v) {
  if (!map.has(key)) map.set(key, new Map());
  const s = map.get(key);
  s.set(k, (s.get(k) || 0) + v);
}
export function sumSeries(list) {
  const out = new Map();
  for (const s of list) for (const [k, v] of s) out.set(k, (out.get(k) || 0) + v);
  return out;
}

/** Route series -> city series. A city's traffic is everyone arriving plus everyone departing. */
export function citySeries(routes) {
  const out = new Map();
  for (const [name, s] of routes) for (const city of routeEnds(name)) for (const [k, v] of s) add(out, city, k, v);
  return out;
}

/**
 * The 12 months up to `k`, and the change on the 12 before. The change only uses months published in both years.
 * -> { total, months, change (fraction, null when there is nothing to compare with) }
 */
export function lastYear(series, k, published) {
  let total = 0, months = 0, now = 0, before = 0;
  for (let i = 0; i < 12; i++) {
    const m = shift(k, -i), p = shift(m, -12);
    if (!published.has(m)) continue;
    total += at(series, m);
    months++;
    if (published.has(p)) { now += at(series, m); before += at(series, p); }
  }
  return { total, months, change: before > 0 ? now / before - 1 : null };
}

/** Names ranked by their last 12 months: [{ name, value, change }], highest first. */
export function ranking(map, k, published) {
  return [...map].map(([name, s]) => { const y = lastYear(s, k, published); return { name, value: y.total, change: y.change }; })
    .filter((r) => r.value > 0).sort((a, b) => b.value - a.value || (a.name < b.name ? -1 : 1));
}

export function peak(series) {
  let best = null;
  for (const [k, v] of series) if (!best || v > best.value || (v === best.value && k < best.month)) best = { month: k, value: v };
  return best;
}

/** Average traffic per calendar month over the last `years` full years, as % above or below an average month. Null if not enough data. */
export function seasonality(series, k, published, years = 3) {
  const sums = Array(12).fill(0), n = Array(12).fill(0);
  for (let i = 0; i < years * 12; i++) {
    const m = shift(k, -i);
    if (!published.has(m)) continue;
    if (!series.has(m)) return null;                                     // not served all the way through: no honest season
    sums[(m % 100) - 1] += series.get(m);
    n[(m % 100) - 1]++;
  }
  if (n.some((x) => !x)) return null;
  const avg = sums.map((s, i) => s / n[i]), mean = avg.reduce((a, b) => a + b, 0) / 12;
  return mean > 0 ? avg.map((v, i) => ({ month: i + 1, index: (v / mean - 1) * 100 })) : null;
}

const servedMonths = (series) => [...series].filter(([, v]) => v > 0).map(([k]) => k);
export const firstServed = (series) => Math.min(...servedMonths(series));
export const lastServed = (series) => Math.max(...servedMonths(series));

/**
 * Rows for a monthly line: one per month from first to last, null where nothing was published so the line breaks.
 * `absent` is what a missing month means in a published table: 0 for a route (nobody flew it), null for an airline (it did not report).
 */
export function monthlyRows(series, published, measure, { absent = 0, ...extra } = {}) {
  if (!servedMonths(series).length) return [];
  return monthsFrom(firstServed(series), lastServed(series)).map((k) => ({ period: monthDate(k), [measure]: published.has(k) ? series.get(k) ?? absent : null, ...extra }));
}

/** Average passengers per published month in each fiscal year, so years with a missing month (or still running) compare fairly. */
export function yearlyAverage(series, published, from, to) {
  const out = new Map();
  for (const k of monthsFrom(from, to)) {
    if (!published.has(k)) continue;
    const y = Math.floor(k / 100) - (k % 100 < 4 ? 1 : 0), fy = `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
    const t = out.get(fy) || { fy, sum: 0, months: 0 };
    t.sum += at(series, k); t.months++;
    out.set(fy, t);
  }
  return [...out.values()].map((t) => ({ fy: t.fy, value: t.sum / t.months, months: t.months }));
}

/**
 * All domestic passengers by month. Normally the sum of the airlines; where an airline's file is missing at the source (Jet Airways,
 * Apr-Dec 2015) the city-pair tables, which are complete, are clearly higher and are used instead.
 */
export function domesticTotal(airlines, routes) {
  const out = new Map(airlines);
  for (const [k, v] of routes) if (!out.has(k) || v > 1.02 * at(out, k)) out.set(k, v);
  return out;
}

const MIN_ROUTE = 500;                                                   // below this a "new route" is usually a charter or a diversion
const MIN_RECORD = 5000, RECORD_HISTORY = 24;

/**
 * What changed in month `k` -> { comparable, up, down, started, stopped }.
 * up/down: served in both this month and the same month last year, by change in passengers.
 * started: at least 500 passengers, none in any published month of the year before. `last` = when it was last served (null = never).
 * stopped: none this month, at least 500 in the published month before.
 */
export function monthChanges(map, k, published) {
  const y = shift(k, -12), comparable = published.has(y);
  let prev = shift(k, -1);
  const first = Math.min(...published);
  while (!published.has(prev) && prev > first) prev = shift(prev, -1);
  const year = Array.from({ length: 12 }, (_, i) => shift(k, -1 - i)).filter((m) => published.has(m));
  const moved = [], started = [], stopped = [];
  for (const [name, s] of map) {
    const now = at(s, k), was = at(s, y);
    if (comparable && now > 0 && was > 0) moved.push({ name, value: now, before: was, diff: now - was, change: now / was - 1 });
    if (now >= MIN_ROUTE && year.length && year.every((m) => !at(s, m))) {
      const earlier = [...s].filter(([m, v]) => m < k && v > 0).map(([m]) => m);
      started.push({ name, value: now, last: earlier.length ? Math.max(...earlier) : null });
    }
    if (!now && at(s, prev) >= MIN_ROUTE) stopped.push({ name, value: at(s, prev), last: prev });
  }
  moved.sort((a, b) => b.diff - a.diff);
  const high = (a, b) => b.value - a.value;
  return { comparable, up: moved.filter((m) => m.diff > 0), down: moved.filter((m) => m.diff < 0).reverse(), started: started.sort(high), stopped: stopped.sort(high) };
}

/** Names whose month `k` beat every earlier month: [{ name, value, before: { month, value } }]. */
export function records(map, k) {
  const out = [];
  for (const [name, s] of map) {
    const now = at(s, k), earlier = new Map([...s].filter(([m]) => m < k));
    if (now < MIN_RECORD || earlier.size < RECORD_HISTORY) continue;
    const best = peak(earlier);
    if (now > best.value) out.push({ name, value: now, before: best });
  }
  return out.sort((a, b) => b.value - a.value);
}

export function pct(change, digits = 1) {
  if (change === null || change === undefined || !Number.isFinite(change)) return "–";
  if (change > 9.99) return "over 10×";
  const v = Math.abs(change * 100);
  return `${change < 0 && Number(v.toFixed(digits)) ? "−" : Number(v.toFixed(digits)) ? "+" : ""}${v.toFixed(v >= 100 ? 0 : digits)}%`;
}

/** Repeatable random numbers from a text seed, so everyone gets the same quiz on the same day. */
export function seeded(text) {
  let h = 1779033703 ^ text.length;
  for (const c of text) { h = Math.imul(h ^ c.charCodeAt(0), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}
export function pickSome(list, n, random) {
  const pool = [...list], out = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
  return out;
}

const range = (set) => ({ first: Math.min(...set), last: Math.max(...set) });

/** Everything the pages need, queried once. `routes` joins both directions and all airports of a city (Goa, Mumbai). */
export async function loadFacts(db) {
  const q = async (sql) => (await db.query(sql)).rows;
  const [pairs, routeMonths, air, carriers, intl, places] = await Promise.all([
    q(`SELECT least(o.city, d.city) AS a, greatest(o.city, d.city) AS b, f.period_key AS k, SUM(f.pax) AS pax FROM fact_route_monthly AS f
JOIN dim_place AS o ON f.origin_key = o.place_key JOIN dim_place AS d ON f.dest_key = d.place_key WHERE o.city <> d.city GROUP BY 1, 2, 3 HAVING SUM(f.pax) > 0`),
    q("SELECT DISTINCT period_key AS k FROM fact_route_monthly"),
    q(`SELECT a.airline AS airline, s.segment AS segment, f.period_key AS k, SUM(f.pax) AS pax, SUM(f.pax_km_million) AS rpk, SUM(f.ask_million) AS ask, SUM(f.cargo_t) AS cargo
FROM fact_airline_monthly AS f JOIN dim_airline AS a ON f.airline_key = a.airline_key JOIN dim_segment AS s ON f.segment_key = s.segment_key
WHERE a.airline_type = 'Airline' GROUP BY 1, 2, 3`),
    q(`SELECT c.carrier AS carrier, f.period_key AS k, SUM(f.pax) AS pax FROM fact_intl_airline_monthly AS f JOIN dim_carrier AS c ON f.carrier_key = c.carrier_key
WHERE c.carrier_origin = 'Foreign' GROUP BY 1, 2 HAVING SUM(f.pax) > 0`),
    q(`SELECT o.city AS a, o.domain AS ad, d.city AS b, f.period_key AS k, SUM(f.pax) AS pax FROM fact_intl_citypair_quarterly AS f
JOIN dim_place AS o ON f.origin_key = o.place_key JOIN dim_place AS d ON f.dest_key = d.place_key WHERE o.domain <> d.domain GROUP BY 1, 2, 3, 4 HAVING SUM(f.pax) > 0`),
    q("SELECT DISTINCT p.city AS city, p.place AS place FROM dim_place AS p JOIN fact_route_monthly AS f ON f.origin_key = p.place_key OR f.dest_key = p.place_key WHERE p.city <> p.place"),
  ]);
  const routes = new Map(), domestic = new Map(), international = new Map(), airline = new Map(), foreign = new Map(), abroad = new Map(), seats = new Map();
  for (const r of pairs) add(routes, routeName(r.a, r.b), r.k, r.pax);
  const airMonths = new Set();
  for (const r of air) {
    airMonths.add(r.k);
    if (r.pax !== null) { add(r.segment === "Domestic" ? domestic : international, r.airline, r.k, r.pax); add(airline, r.airline, r.k, r.pax); }
    if (!seats.has(r.airline)) seats.set(r.airline, new Map());
    const s = seats.get(r.airline).get(r.k) || { rpk: 0, ask: 0, cargo: 0 };
    s.rpk += r.rpk || 0; s.ask += r.ask || 0; s.cargo += r.cargo || 0;
    seats.get(r.airline).set(r.k, s);
  }
  for (const map of [airline, domestic, international]) for (const [name, m] of map) if (!servedMonths(m).length) map.delete(name);   // cargo airlines
  const carrierMonths = new Set(), quarters = new Set();
  for (const r of carriers) { carrierMonths.add(r.k); add(foreign, r.carrier, r.k, r.pax); }
  for (const r of intl) {                                               // Indian city -> foreign city -> quarter
    const [home, away] = r.ad === "India" ? [r.a, r.b] : [r.b, r.a];
    quarters.add(r.k);
    if (!abroad.has(home)) abroad.set(home, new Map());
    add(abroad.get(home), away, r.k, r.pax);
  }
  const cities = citySeries(routes);
  const published = { routes: new Set(routeMonths.map((r) => r.k)), airlines: airMonths, foreign: carrierMonths, quarters };
  const airports = new Map();
  for (const p of places) airports.set(p.city, [...(airports.get(p.city) || []), p.place].sort());
  const national = sumSeries(routes.values());
  for (const k of published.routes) if (!national.has(k)) national.set(k, 0);   // April 2020: published, and empty
  return { routes, cities, airline, domestic, international, foreign, abroad, seats, airports, published,
    national, nationalAir: { Domestic: domesticTotal(sumSeries(domestic.values()), national), International: sumSeries(international.values()) },
    span: { routes: range(published.routes), airlines: range(airMonths), foreign: range(carrierMonths), quarters: range(quarters) } };
}
