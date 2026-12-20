// Themes ("skins"). A theme is a folder: themes/<id>/theme.css (required) and themes/<id>/theme.js (optional).
//
// To add one:
//   1. make themes/<id>/theme.css; scope everything under  html[data-skin="<id>"]  and set the colour tokens
//      from styles.css (--bg --surface --surface-2 --line --text --text-2 --text-3 --accent --series-1..8 --seq-0..3 ...)
//      on  html:root[data-skin="<id>"]  so they beat the light/dark rules; set `color-scheme` to light or dark
//      (charts and the video read it).
//   2. optionally make themes/<id>/theme.js exporting  activate(ctx)  that may return a  deactivate()  function.
//   3. optionally make themes/<id>/splash.js for the loading screen (set --splash-scene:<id> on #splash in theme.css;
//      API in splash/splash.js; preview with index.html?splash=demo&skin=<id>).
//   4. add one entry below, and the file names to PRECACHE in sw.js.
// Nothing else in the app knows about individual themes.
export const THEMES = [
  { id: "classic", name: "Classic", blurb: "Clean cards, light or dark.", modes: true, color: "#2a78d6",
    swatch: ["#f5f5f3", "#fcfcfb", "#2a78d6", "#eb6834", "#1baf7a"] },
  { id: "liquid-glass", name: "Liquid Glass", blurb: "Frosted panes over soft colour, capsule controls, a floating toolbar. Light or dark.", modes: true, color: "#e8ecf8",
    swatch: ["#e8ecf8", "#8fb8ff", "#ffb4d2", "#9ee8d4", "#0a66d6"] },
  { id: "board", name: "Departure Board", blurb: "An airport board: gate rail, boarding-pass cards, split-flap numbers, amber on black.", modes: false, js: true, color: "#07080a",
    swatch: ["#07080a", "#171a1f", "#ffb000", "#3ee0ff", "#6bff8a"] },
  { id: "gazette", name: "Gazette", blurb: "A broadsheet: masthead, serif headlines, ruled columns instead of boxes, ink on newsprint.", modes: false, color: "#f4efe4",
    swatch: ["#f4efe4", "#1b1713", "#8c1c13", "#1f4e79", "#b07d12"] },
  { id: "blueprint", name: "Blueprint", blurb: "A technical drawing: cyanotype paper, drafting grid, white linework, sheet numbers.", modes: false, color: "#0c3d6e",
    swatch: ["#0c3d6e", "#f2f9ff", "#ffe066", "#7fe0ff", "#ff9ec7"] },
  { id: "radar", name: "Radar", blurb: "An air-traffic scope: green phosphor, range rings, a sweeping beam, bracketed data blocks.", modes: false, color: "#020a05",
    swatch: ["#020a05", "#3dff7a", "#ffd24a", "#4de1ff", "#ff6bd6"] },
  { id: "cockpit", name: "Cockpit", blurb: "A glass panel: bezelled screens, dial readouts, an annunciator strip, a mode-control bar at the bottom.", modes: false, color: "#0a0c10",
    swatch: ["#0a0c10", "#29d3ff", "#3ddc84", "#ffb020", "#ff4fd8"] },
];
export const DEFAULT = "classic";
const KEY = "dgca.skin";
const ok = (id) => THEMES.some((t) => t.id === id);

export function current() {
  let id = null;
  try { id = new URLSearchParams(location.search).get("skin") || localStorage.getItem(KEY); } catch { /* storage blocked */ }
  return ok(id) ? id : DEFAULT;
}

let undo = null, token = 0;
/** Switch theme: swaps the stylesheet, runs the theme's optional script, remembers the choice. Resolves when the CSS is in. */
export async function apply(id, { remember = true } = {}) {
  if (!ok(id)) id = DEFAULT;
  const t = THEMES.find((x) => x.id === id), mine = ++token, root = document.documentElement;
  if (undo) { try { undo(); } catch { /* a broken theme must not break the next one */ } undo = null; }
  if (id !== DEFAULT) {
    let link = document.getElementById("skin-css");
    if (!link) { link = document.createElement("link"); link.rel = "stylesheet"; link.id = "skin-css"; document.head.append(link); }
    const href = `themes/${id}/theme.css`;
    if (!link.getAttribute("href")?.endsWith(href)) {
      await new Promise((res) => { link.onload = link.onerror = res; link.href = href; });
    }
  } else document.getElementById("skin-css")?.remove();
  if (mine !== token) return;  // a newer choice won while this one was loading
  root.dataset.skin = id;
  root.dataset.modes = t.modes ? "yes" : "none";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t.color);
  if (remember) try { localStorage.setItem(KEY, id); } catch { /* ignore */ }
  if (t.js) {
    try { const m = await import(`./${id}/theme.js`); if (mine === token) undo = m.activate?.({ root }) || null; else m.activate?.({ root })?.(); } catch (e) { console.warn(`theme ${id}: script failed`, e); }
  }
  dispatchEvent(new CustomEvent("skinchange", { detail: id }));
}
