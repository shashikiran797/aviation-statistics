// Google Analytics 4, loaded only after the visitor accepts analytics cookies, and only on the live site
// (local runs and tests are not counted). Declining or ignoring the banner sends nothing to Google.
const ID = "G-RGBWBCVM77";
const HOST = "me.shashikiranms.in";
const KEY = "dgca.analytics";                                   // "yes" | "no" | unset
const PAGES = ["look", "new", "news", "stories", "compare", "quiz"];

/** The address to report for a view. What a visitor built or typed (shared dashboards, chart specs) is never included. */
export function viewPath(view, hash = "") {
  if (view === "cat") return "/catalog";
  if (view === "chart") return "/chart";                        // the rest of a chart link is the whole chart definition
  if (view === "dash") return /[#&]d=/.test(hash) ? "/shared" : "/";
  if (!PAGES.includes(view)) return "/";
  return hash.startsWith(`#/${view}`) ? hash.slice(1) : `/${view}`;
}

/** The full URL sent as page_location: site folder + view path, keeping only campaign (utm_*) parameters. */
export function viewUrl(loc, view) {
  const utm = new URLSearchParams([...new URLSearchParams(loc.search)].filter(([k]) => k.startsWith("utm_"))).toString();
  const query = utm ? `?${utm}` : "";
  if (view === "static") return loc.origin + loc.pathname + query;   // a generated page: its address is already public
  const root = loc.origin + loc.pathname.replace(/(index\.html)?\/?$/, "");
  return root + viewPath(view, loc.hash) + query;
}

const enabled = () => !/^G-X+$/.test(ID) && globalThis.location?.hostname === HOST;
/** True on the live site, where the visitor can be asked. */
export const analyticsLive = enabled;

let loaded = false, pending = null, sentUrl = null;

const choice = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
function gtag() { window.dataLayer.push(arguments); }            // gtag.js needs the arguments object, not an array

function load() {
  if (loaded) return;
  loaded = true;
  window.dataLayer = window.dataLayer || [];
  gtag("consent", "default", { analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
  gtag("js", new Date());
  gtag("config", ID, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false });
  document.head.append(Object.assign(document.createElement("script"), { async: true, src: `https://www.googletagmanager.com/gtag/js?id=${ID}` }));
}

function send() {
  if (!pending || pending.url === sentUrl) return;              // redraws of the same view (theme or filter changes) are not counted again
  load();
  window[`ga-disable-${ID}`] = false;
  sentUrl = pending.url;
  gtag("set", { page_location: pending.url, page_title: pending.title });   // also used by the events GA records on its own
  gtag("event", "page_view");
}

/** Remove the cookies Google Analytics set, on this host and its parent domains. */
function clearCookies() {
  const parts = location.hostname.split(".");
  const domains = [undefined, ...parts.slice(0, -1).map((_, i) => "." + parts.slice(i).join("."))];
  for (const c of document.cookie.split(";")) {
    const name = c.split("=")[0].trim();
    if (name !== "_ga" && !name.startsWith("_ga_")) continue;
    for (const d of domains) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${d ? `; domain=${d}` : ""}`;
  }
}

function decide(yes) {
  try { localStorage.setItem(KEY, yes ? "yes" : "no"); } catch { /* private mode: the choice lasts until the page closes */ }
  document.getElementById("ga-consent")?.remove();
  if (yes) { sentUrl = null; send(); return; }
  window[`ga-disable-${ID}`] = true;
  if (loaded) gtag("consent", "update", { analytics_storage: "denied" });
  clearCookies();
}

const CSS = `#ga-consent{position:fixed;left:12px;right:12px;bottom:max(12px,env(safe-area-inset-bottom));z-index:9000;max-width:560px;margin:0 auto;display:flex;gap:12px;align-items:center;flex-wrap:wrap;
padding:12px 14px;border-radius:12px;border:1px solid var(--line,#e2e1dc);background:var(--surface,#fcfcfb);color:var(--text,#0b0b0b);box-shadow:0 6px 24px rgba(0,0,0,.18);font:13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
#ga-consent .ga-text{flex:1 1 240px}#ga-consent strong{display:block;margin-bottom:2px;font-size:14px}#ga-consent p{margin:0;color:var(--text-2,#52514e)}#ga-consent .ga-btns{display:flex;gap:8px;margin-left:auto}
#ga-consent button{font:inherit;padding:6px 14px;border-radius:8px;cursor:pointer;border:1px solid var(--line,#e2e1dc);background:var(--surface,#fcfcfb);color:inherit}
#ga-consent button.yes{background:var(--accent,#2a78d6);border-color:var(--accent,#2a78d6);color:var(--accent-ink,#fff)}`;

/** Ask (or ask again) whether Google Analytics cookies are allowed. */
export function openConsent() {
  if (!enabled() || document.getElementById("ga-consent")) return;
  if (!document.getElementById("ga-consent-css")) document.head.append(Object.assign(document.createElement("style"), { id: "ga-consent-css", textContent: CSS }));
  const mk = (cls, text, yes) => Object.assign(document.createElement("button"), { type: "button", className: cls, textContent: text, onclick: () => decide(yes) });
  const box = Object.assign(document.createElement("section"), { id: "ga-consent" });
  box.setAttribute("aria-label", "Analytics cookies");
  const now = choice();
  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const text = el("div", { className: "ga-text" },
    el("strong", { textContent: "Help improve this site?" }),
    el("p", { textContent: now
      ? `Analytics cookies are currently ${now === "yes" ? "on" : "off"}. You can switch any time.`
      : "Analytics cookies tell us which pages people visit, so we can see what is useful. Your dashboards, filters and questions are never shared. You can change your mind any time from the ⋯ menu." }));
  box.append(text, el("div", { className: "ga-btns" }, mk("no", "No thanks", false), mk("yes", "Yes, that's fine", true)));
  document.body.append(box);
}

/** Count a view if the visitor has accepted; otherwise ask once. */
export function trackView(view, title) {
  if (!enabled()) return;
  pending = { url: viewUrl(location, view), title };
  const c = choice();
  if (c === "yes") send();
  else if (c === null) openConsent();
}
