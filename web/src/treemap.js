// Treemap: one box per value of the dimension, box area = the first measure. Other measures show in the tooltip.
import { fmt, fmtFull } from "./format.js";
import { canTreemap, treemapTiles, squarify } from "./treemap-data.js";
export { canTreemap };

const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs = {}, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text !== undefined) e.textContent = text; return e; };
const div = (cls, text) => { const e = document.createElement("div"); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

export function renderTreemap(host, { spec, rows, catalog, onPick, showTip, hideTip, room }) {
  const M = catalog.measures, [sm] = spec.measures, dn = spec.dimensions[0];
  const info = document.createElement("p"), box = div();
  info.className = "hint";
  box.style.position = "relative";
  host.append(box, info);
  const { tiles, total, dropped } = treemapTiles(spec, rows);
  const draw = () => {
    const width = Math.max(300, host.clientWidth - 20), height = room ? Math.max(320, room - 60) : Math.min(560, Math.max(320, width * 0.6));
    const gap = 2, colors = Array.from({ length: 8 }, (_, i) => css(`--series-${i + 1}`)), surface = css("--surface") || "white", text = css("--text");
    const svg = svgEl("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", class: "treemap",
      "aria-label": `${M[sm].label} by ${catalog.dimensions[dn].label.toLowerCase()}, one box each, area shows size` });
    squarify(tiles, width, height).forEach((t, i) => {
      const w = Math.max(0, t.w - gap), h = Math.max(0, t.h - gap);
      const g = svgEl("g", { transform: `translate(${t.x + gap / 2},${t.y + gap / 2})`, tabindex: "0", style: "cursor:pointer", "aria-label": `${t.name}: ${fmtFull(t.value)}` });
      g.append(svgEl("rect", { width: w, height: h, rx: 2, fill: colors[i % colors.length], "fill-opacity": 0.85 }));
      const fs = Math.max(9, Math.min(22, Math.sqrt(w * h) / 7)), per = fs * 0.58;
      if (w > 30 && h > fs * 1.2) {
        const name = t.name.length * per > w - 8 ? t.name.slice(0, Math.max(1, Math.floor((w - 8) / per) - 1)) + "…" : t.name;
        const label = svgEl("text", { x: w / 2, y: h / 2, "text-anchor": "middle", "pointer-events": "none", fill: text, stroke: surface, "stroke-width": 3, "paint-order": "stroke", "font-size": fs, "font-weight": 700 });
        label.append(svgEl("tspan", { x: w / 2, dy: h > fs * 2.4 ? "-0.2em" : "0.35em" }, name));
        if (h > fs * 2.4) label.append(svgEl("tspan", { x: w / 2, dy: "1.2em", "font-weight": 500 }, fmt(t.value, M[sm].format === "number" ? "number" : M[sm].format)));
        g.append(label);
      }
      const show = (e) => {
        const b = div();
        b.append(div("th", t.name));
        const line = (l, v) => { const r = div("tr"), a = document.createElement("span"), c = document.createElement("b"); a.className = "tl"; a.textContent = l; c.textContent = v; r.append(a, c); b.append(r); };
        for (const m of spec.measures) line(M[m].label, fmtFull(t.row[m]) + (M[m].unit === "%" ? "%" : ""));
        line("Share of total", `${(t.share * 100).toFixed(1)}%`);
        const bb = g.getBoundingClientRect();
        showTip(b, e.clientX ?? bb.right, e.clientY ?? bb.top);
      };
      g.addEventListener("pointermove", show); g.addEventListener("focus", show);
      g.addEventListener("pointerleave", hideTip); g.addEventListener("blur", hideTip);
      g.addEventListener("click", () => onPick && onPick(dn, t.name));
      g.addEventListener("keydown", (e) => { if (e.key === "Enter") g.dispatchEvent(new Event("click")); });
      svg.append(g);
    });
    box.replaceChildren(svg);
  };
  draw();
  info.textContent = tiles.length ? `Box area shows ${M[sm].label.toLowerCase()}; total ${fmt(total, M[sm].format === "number" ? "number" : M[sm].format)}.${dropped ? ` ${dropped} with no value not shown.` : ""}`
    : `No ${M[sm].label.toLowerCase()} above zero for these filters.`;
}
