// News: pure helpers (no DOM), shared by the page and the tests. Articles come from web/data/news/<year>.json.
export const NEWS_KINDS = { topic: "Topic", airline: "Airline", airport: "Airport", city: "City" };
const FIELD = { topic: "topics", airline: "airlines", airport: "airports", city: "cities" };

/** Articles that match every filter: { topic, airline, airport, city } (one value each) and free text `q` (all words, anywhere in title, summary, source). */
export function filterArticles(arts, { q = "", ...tags } = {}) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return arts.filter((a) => {
    for (const [kind, v] of Object.entries(tags)) if (v && !a[FIELD[kind]].includes(v)) return false;
    if (!words.length) return true;
    const hay = `${a.title} ${a.summary} ${a.source}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** [{ day: "2026-12-17", items: [...] }] in the order given (articles are already newest first). */
export function byDay(arts) {
  const out = [];
  for (const a of arts) {
    if (out.at(-1)?.day !== a.published) out.push({ day: a.published, items: [] });
    out.at(-1).items.push(a);
  }
  return out;
}

/** Tags of one article as [{ kind, name, label }], most specific first. */
export function tagsOf(a, manifest) {
  return [
    ...a.airlines.map((name) => ({ kind: "airline", name, label: name, look: manifest.airlines?.[name]?.look || null })),
    ...a.airports.map((name) => ({ kind: "airport", name, label: name })),
    ...a.cities.filter((c) => !a.airports.some((p) => manifest.airports?.[p]?.city === c)).map((name) => ({ kind: "city", name, label: name, look: "city" })),
    ...a.topics.map((name) => ({ kind: "topic", name, label: manifest.topics?.[name]?.label || name })),
  ];
}

/** Years to load, newest first, until at least `want` articles are in hand: [2026, 2025]. */
export function yearsToLoad(manifest, want, loaded = []) {
  let have = loaded.reduce((n, y) => n + (manifest.years[y] || 0), 0);
  const out = [];
  for (const y of Object.keys(manifest.years).sort().reverse()) {
    if (have >= want) break;
    if (!loaded.includes(y)) { out.push(y); have += manifest.years[y]; }
  }
  return out;
}
