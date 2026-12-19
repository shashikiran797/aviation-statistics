// Google Analytics 4 in cookieless mode: consent is denied for all storage, so no cookies are set and no banner is shown.
// Nothing loads until ID is a real Measurement ID, and only on the live site (local runs and tests are not counted).
const ID = "G-XXXXXXXXXX";
const HOST = "me.shashikiranms.in";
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
let last = null;

function gtag() { window.dataLayer.push(arguments); }            // gtag.js needs the arguments object, not an array

/** Count a view. Redraws of the same view (theme or filter changes) are not counted again. */
export function trackView(view, title) {
  if (!enabled()) return;
  const url = viewUrl(location, view);
  if (url === last) return;
  if (last === null) {
    window.dataLayer = window.dataLayer || [];
    gtag("consent", "default", { analytics_storage: "denied", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
    gtag("js", new Date());
    gtag("config", ID, { send_page_view: false, page_location: url });
    document.head.append(Object.assign(document.createElement("script"), { async: true, src: `https://www.googletagmanager.com/gtag/js?id=${ID}` }));
  }
  last = url;
  gtag("set", { page_location: url, page_title: title });       // also used by the events GA records on its own
  gtag("event", "page_view");
}
