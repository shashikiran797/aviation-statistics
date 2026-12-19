// Offline support. App shell: stale-while-revalidate. Vendor (DuckDB-WASM etc): cache-first.
// Data: network-first with cache fallback. Range requests (Parquet) go straight to the network.
const V = "v21";
const SHELL = `shell-${V}`, VENDOR = `vendor-${V}`, DATA = `data-${V}`;
const PRECACHE = ["./", "index.html", "styles.css", "manifest.webmanifest", "icons/icon.svg", "icons/favicon-32.png", "splash/splash.js", "splash/data.js",
  "themes/registry.js", "themes/board/theme.css", "themes/board/splash.js", "themes/board/theme.js", "themes/gazette/theme.css", "themes/gazette/splash.js", "themes/blueprint/theme.css", "themes/blueprint/splash.js", "themes/radar/theme.css", "themes/radar/splash.js", "themes/cockpit/theme.css", "themes/cockpit/splash.js", "src/ai.js", "src/analytics.js", "src/app.js", "src/blocks3d.js", "src/camera3d.js", "src/catalog.js", "src/changes.js", "src/charts.js", "src/compare.js", "src/news.js", "src/news-data.js", "src/db.js", "src/facts.js", "src/format.js", "src/geo.js", "src/image.js", "src/libs.js", "src/map3d.js", "src/quadrant.js", "src/quadrant-data.js", "src/treemap.js", "src/treemap-data.js",
  "src/pages.js", "src/profile.js", "src/quiz.js", "src/race.js", "src/spec.js", "src/starter.js", "src/store.js", "src/stories.js"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !k.endsWith(`-${V}`)).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function put(name, req, res) {
  if (res.ok && res.status === 200) (await caches.open(name)).put(req, res.clone());
  return res;
}
const networkFirst = (name, req) => fetch(req).then(r => put(name, req, r)).catch(() => caches.match(req));
const cacheFirst = (name, req) => caches.match(req).then(h => h || fetch(req).then(r => put(name, req, r)));
const swr = (name, req) => caches.match(req).then(h => {
  const net = fetch(req).then(r => put(name, req, r)).catch(() => h);
  return h || net;
});

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || req.headers.has("range")) return;
  const p = url.pathname;
  if (p.includes("/vendor/")) e.respondWith(cacheFirst(VENDOR, req));
  else if (p.includes("/data/")) e.respondWith(networkFirst(DATA, req));
  else e.respondWith(swr(SHELL, req));
});
