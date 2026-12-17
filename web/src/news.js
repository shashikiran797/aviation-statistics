// "News": aviation stories gathered by the news-curator agent, tagged by topic, airline, airport and city. #/news/<kind>/<name> filters.
import { NEWS_KINDS, filterArticles, byDay, tagsOf, yearsToLoad } from "./news-data.js";
import { el, section, copyLink, path, lookLink } from "./pages.js";

const cache = {};
const getJson = (url) => (cache[url] ||= fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); }).catch((e) => { delete cache[url]; throw e; }));
export const newsManifest = () => getJson("data/news/manifest.json").catch(() => null);
export const newsYear = (y) => getJson(`data/news/${y}.json`);

const dayText = (d) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const PAGE = 40;

function tagLink(t, active) {
  const a = el("a", { href: path("news", t.kind, t.name), className: `ntag ${t.kind}${active ? " on" : ""}`, textContent: t.label, title: `More news: ${t.name}` });
  return a;
}

function articleRow(a, manifest, current) {
  const tags = tagsOf(a, manifest);
  const link = el("a", { href: a.url, target: "_blank", rel: "noopener noreferrer", className: "news-title", textContent: a.title });
  return el("li", { className: "news-item" },
    el("h3", {}, link),
    el("p", { className: "news-meta", textContent: `${a.source}` }),
    el("p", { className: "news-sum", textContent: a.summary }),
    el("p", { className: "news-tags" }, ...tags.map((t) => tagLink(t, current.kind === t.kind && current.name === t.name))));
}

/** "In the news" card for a city or airline page, or null when nothing is tagged. */
export async function newsCard(ctx, kind, name) {
  const m = await newsManifest();
  const n = m && (kind === "city" ? m.cities[name]?.n : m.airlines[name]?.n);
  if (!n) return null;
  const arts = [];
  for (const y of yearsToLoad(m, 6)) arts.push(...await newsYear(y));
  const mine = filterArticles(arts, { [kind]: name }).slice(0, 5);
  const card = section("In the news", `${n} ${n === 1 ? "story" : "stories"} tagged ${name}`, el("ul", { className: "news-mini" }, ...mine.map((a) => el("li", {}, el("a", { href: a.url, target: "_blank", rel: "noopener noreferrer", textContent: a.title }), el("span", { className: "hint", textContent: ` ${a.source}, ${a.published}` })))),
    el("p", {}, el("a", { href: path("news", kind, name), textContent: n > mine.length ? `All ${n} stories` : "Open in News" })));
  card.classList.add("w-12");
  return card;
}

export async function newsPage(ctx, host, [kind, name]) {
  const m = await newsManifest();
  const head = (sub) => el("div", { className: "page-head" }, el("div", {}, el("h2", { textContent: "Aviation news" }), el("p", { className: "hint", textContent: sub })));
  if (!m || !m.total) {
    host.append(head("No stories yet."), el("p", { className: "empty", textContent: "Stories appear here once the news update has run." }));
    return "News";
  }
  const filters = { topic: "", airline: "", airport: "", city: "" };
  if (NEWS_KINDS[kind] && name) filters[kind] = name;
  let q = "", shown = PAGE, loaded = [];
  const all = [];
  const load = async (want) => { for (const y of yearsToLoad(m, want, loaded)) { all.push(...await newsYear(y)); loaded.push(y); } all.sort((a, b) => (a.published < b.published ? 1 : a.published > b.published ? -1 : 0)); };
  await load(PAGE);

  const updated = new Date(m.updated).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const search = el("input", { type: "search", placeholder: "Search headlines and summaries…", ariaLabel: "Search news" });
  const select = (k, label, items) => {
    const s = el("select", { ariaLabel: label }, el("option", { value: "", textContent: `${label}: all` }), ...items.map(([v, text]) => el("option", { value: v, textContent: text })));
    s.value = filters[k];
    s.onchange = () => ctx.go(s.value ? path("news", k, s.value) : path("news"));
    return s;
  };
  const sorted = (obj, text) => Object.entries(obj).sort((a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1)).map(([v, e]) => [v, `${text(v, e)} (${e.n})`]);
  const chips = el("div", { className: "chips news-topics" }, el("a", { href: path("news"), className: `chip pick${filters.topic ? "" : " on"}`, textContent: "All" }),
    ...sorted(m.topics, (t, e) => e.label).map(([t, text]) => el("a", { href: path("news", "topic", t), className: `chip pick${filters.topic === t ? " on" : ""}`, textContent: text })));
  const bar = el("div", { className: "frow news-filters" }, select("airline", "Airline", sorted(m.airlines, (v) => v)), select("airport", "Airport", sorted(m.airports, (v, e) => `${v} ${e.name}`)), select("city", "City", sorted(m.cities, (v) => v)), copyLink());
  const list = el("ol", { className: "news-list" }), more = el("button", { className: "ghost", textContent: "Show more" }), count = el("p", { className: "hint" });
  const active = Object.entries(filters).find(([, v]) => v);
  const cur = { kind: active?.[0], name: active?.[1] };
  const lookKind = active && (kind === "city" ? "city" : kind === "airline" ? m.airlines[name]?.look : null);

  const draw = async () => {
    let hits = filterArticles(all, { ...filters, q });
    if (hits.length < shown && loaded.length < Object.keys(m.years).length) { await load(Infinity); hits = filterArticles(all, { ...filters, q }); }   // a narrow filter: look in older years too
    const page = hits.slice(0, shown);
    list.replaceChildren(...byDay(page).flatMap(({ day, items }) => [el("li", { className: "news-day", textContent: dayText(day) }), ...items.map((a) => articleRow(a, m, cur))]));
    if (!page.length) list.replaceChildren(el("li", { className: "empty", textContent: "No stories match." }));
    const full = loaded.length === Object.keys(m.years).length;
    more.hidden = hits.length <= shown && full;
    count.textContent = `${hits.length.toLocaleString("en-US")}${full ? "" : "+"} ${hits.length === 1 ? "story" : "stories"}${active || q ? " match" : ""}. Updated ${updated}.`;
  };
  search.oninput = () => { q = search.value.trim(); shown = PAGE; draw(); };
  more.onclick = () => { shown += PAGE; draw(); };

  const title = active ? `News: ${name}` : "Aviation news";
  const sub = active ? `Stories tagged ${NEWS_KINDS[kind].toLowerCase()} “${kind === "topic" ? m.topics[name]?.label || name : kind === "airport" ? `${name}, ${m.airports[name]?.name || ""}` : name}”.` : "Headlines gathered from Indian and international outlets, each with a short summary of our own and a link to the original. Tagged by topic, airline, airport and city.";
  host.append(el("div", { className: "page-head" }, el("div", {}, el("h2", { textContent: title }), el("p", { className: "hint", textContent: sub }), lookKind ? el("p", { className: "hint" }, "Traffic figures: ", lookLink(lookKind, name, `${name} in the statistics`)) : null),
    el("div", { className: "frow" }, el("a", { href: "data/news/feed.xml", className: "btn", textContent: "Feed" }))),
    chips, bar, el("div", { className: "page-search" }, search), count, list, more);
  await draw();
  return title;
}
