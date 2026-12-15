// Quadrant chart (2x2 matrix): one dot per value of the first dimension, measure 1 across, measure 2 up, optional measure 3 as dot area,
// optional second dimension as colour. Dashed lines at the median split the plot into four zones. Raw values or percentile ranks.
import { Plot } from "./libs.js";
import { fmt, fmtFull } from "./format.js";
import { canQuadrant, quadrantDots } from "./quadrant-data.js";
export { canQuadrant };

const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

export function renderQuadrant(host, { spec, rows, catalog, onPick, showTip, hideTip, room }) {
  const M = catalog.measures, [xm, ym, sm] = spec.measures, dn = spec.dimensions[0];
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const bar = el("div", "quad-bar"), info = el("p", "hint"), box = el("div");
  box.style.position = "relative";
  let rank = false, labels = true;
  const toggle = (text, get, set) => { const b = el("button", "", text); b.ariaPressed = String(get()); b.onclick = () => { set(!get()); b.ariaPressed = String(get()); draw(); }; return b; };
  bar.append(toggle("Percentile rank", () => rank, (v) => (rank = v)), toggle("Names", () => labels, (v) => (labels = v)));
  host.append(bar, box, info);

  function draw() {
    const q = quadrantDots(spec, rows, { rank });
    const width = Math.max(300, host.clientWidth - 4), height = room ? Math.max(320, room - 90) : Math.min(520, Math.max(320, width * 0.75));
    const text = css("--text-2"), grid = css("--grid");
    const groups = [...new Set(q.dots.map((d) => d.group).filter(Boolean))];
    const colors = Array.from({ length: 8 }, (_, i) => css(`--series-${i + 1}`));
    const axis = (m) => (rank ? `${M[m].label} – percentile rank` : M[m].label);
    const tick = (m) => (rank ? (v) => `${v}` : (v) => fmt(v, M[m].format === "number" ? "number" : M[m].format));
    const x0 = Math.min(...q.dots.map((d) => d.x)), x1 = Math.max(...q.dots.map((d) => d.x)), y0 = Math.min(...q.dots.map((d) => d.y)), y1 = Math.max(...q.dots.map((d) => d.y));
    const far = (d) => Math.abs(d.x - q.mx) / ((x1 - x0) || 1) + Math.abs(d.y - q.my) / ((y1 - y0) || 1);   // no size: name the dots furthest from the middle
    const bigs = new Set([...q.dots].sort((a, b) => (sm ? (b.size ?? 0) - (a.size ?? 0) : far(b) - far(a))).slice(0, width < 520 ? 8 : sm ? 20 : 14).map((d) => d.name));   // label the notable dots only
    const lab = labels ? q.dots.filter((d) => bigs.has(d.name)) : [];
    const zone = { tr: "High / high", tl: "Low / high", br: "High / low", bl: "Low / low" };
    const padX = (x1 - x0) * 0.06 || 1, padY = (y1 - y0) * 0.06 || 1;
    const xd = [rank ? -5 : x0 - padX, rank ? 105 : x1 + padX], yd = [rank ? -5 : y0 - padY, rank ? 105 : y1 + padY];
    const corner = (xr, yt, k) => ({ x: xr ? xd[1] : xd[0], y: yt ? yd[1] : yd[0], t: `${zone[k]} · ${q.counts[k]}`, anchor: xr ? "end" : "start", lineAnchor: yt ? "top" : "bottom" });
    const zones = [corner(0, 1, "tl"), corner(1, 1, "tr"), corner(0, 0, "bl"), corner(1, 0, "br")];
    const svg = Plot.plot({
      width, height, marginLeft: 56, marginBottom: 44, marginRight: 16, marginTop: 14,
      style: { background: "transparent", color: text, fontSize: "11px", overflow: "visible" },
      x: { label: axis(xm), domain: xd, grid: true, tickFormat: tick(xm), labelAnchor: "center" },
      y: { label: axis(ym), domain: yd, grid: true, tickFormat: tick(ym), labelAnchor: "center" },
      r: { range: [4, 20] },
      color: groups.length ? { domain: groups, range: colors.slice(0, groups.length), legend: false } : undefined,
      marks: [
        Plot.ruleX([q.mx], { stroke: text, strokeDasharray: "5,4", strokeOpacity: 0.7 }),
        Plot.ruleY([q.my], { stroke: text, strokeDasharray: "5,4", strokeOpacity: 0.7 }),
        ...zones.map((z) => Plot.text([z], { x: "x", y: "y", text: "t", textAnchor: z.anchor, lineAnchor: z.lineAnchor, fontWeight: 700, fill: text, fillOpacity: 0.7 })),
        Plot.dot(q.dots, { x: "x", y: "y", r: sm ? (d) => Math.sqrt(Math.max(d.size ?? 0, 0)) : 5, fill: groups.length ? "group" : css("--series-1"), fillOpacity: 0.8, stroke: css("--surface") || "white", strokeWidth: 1 }),
        Plot.text(lab, { x: "x", y: "y", text: "name", dy: -10, fill: text, fontSize: 10, stroke: css("--surface") || "white", strokeWidth: 3, paintOrder: "stroke" }),
      ],
    });
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `${axis(xm)} against ${axis(ym)}, one dot per ${catalog.dimensions[dn].label.toLowerCase()}`);
    const dots = [...svg.querySelectorAll('g[aria-label="dot"] > *')];
    dots.forEach((c, i) => {
      const d = q.dots[i];
      if (!d) return;
      c.style.cursor = "pointer";
      c.setAttribute("tabindex", "0");
      c.setAttribute("aria-label", `${d.name}: ${fmtFull(d.row[xm])}, ${fmtFull(d.row[ym])}`);
      const show = (e) => {
        const b = el("div");
        b.append(el("div", "th", d.name + (d.group ? ` · ${d.group}` : "")));
        for (const m of spec.measures) { const r = el("div", "tr"); r.append(el("span", "tl", M[m].label), el("b", "", fmtFull(d.row[m]) + (M[m].unit === "%" ? "%" : ""))); b.append(r); }
        const bb = c.getBoundingClientRect();
        showTip(b, e.clientX ?? bb.right, e.clientY ?? bb.top);
      };
      c.addEventListener("pointermove", show); c.addEventListener("focus", show);
      c.addEventListener("pointerleave", hideTip); c.addEventListener("blur", hideTip);
      c.addEventListener("click", () => onPick && onPick(dn, d.name));
      c.addEventListener("keydown", (e) => { if (e.key === "Enter") c.dispatchEvent(new Event("click")); });
    });
    box.replaceChildren(svg);
    if (groups.length) { const lg = el("div", "legend"); groups.forEach((g, i) => { const s = el("span"), sw = el("i"); sw.style.background = colors[i]; s.append(sw, document.createTextNode(g)); lg.append(s); }); box.prepend(lg); }
    info.textContent = `Dashed lines mark the ${rank ? "50th percentile" : "median"} of each measure, so half the dots sit either side.` +
      (sm ? ` Dot area shows ${M[sm].label.toLowerCase()}.` : "") + (q.dropped ? ` ${q.dropped} without both measures not shown.` : "");
  }
  draw();
}
