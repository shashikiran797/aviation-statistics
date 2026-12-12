// A widget's picture: its title, filters, chart and source on one PNG. Everything is drawn on a canvas in the browser; nothing is uploaded.
import { wrap } from "./race.js";
import { el, FONT } from "./camera3d.js";

const SCALE = 2, PAD = 24, BLEED = 24;                               // BLEED: slanted labels reach a little outside their chart
const SVG_STYLE = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity",
  "font-family", "font-size", "font-weight", "font-variant", "text-anchor", "dominant-baseline", "paint-order", "display", "visibility", "white-space"];

/** Charts worth a picture. Tables and headline numbers are better as CSV. */
export const hasPicture = (body) => !!body.querySelector("svg, canvas.view3d");

/** The SVG as an image: page styles do not reach into an image, so every computed style is written onto the copy. */
async function svgImage(svg, width, height) {
  const copy = svg.cloneNode(true), from = [svg, ...svg.querySelectorAll("*")], to = [copy, ...copy.querySelectorAll("*")];
  from.forEach((node, i) => {
    if (node.tagName === "style") return;
    const css = getComputedStyle(node);
    to[i].setAttribute("style", SVG_STYLE.map((p) => `${p}:${css.getPropertyValue(p)}`).join(";"));
  });
  copy.querySelectorAll("style").forEach((s) => s.remove());
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", (width + 2 * BLEED) * SCALE);
  copy.setAttribute("height", (height + 2 * BLEED) * SCALE);
  copy.setAttribute("viewBox", `${-BLEED} ${-BLEED} ${width + 2 * BLEED} ${height + 2 * BLEED}`);
  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(copy));
  await img.decode();
  return img;
}

/** What is worth keeping of a card's body, each with its place on screen: charts, legends and panel names; not buttons or instructions. */
function pieces(body) {
  const out = [], seen = (node) => node.getClientRects().length > 0;
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) {
        if (!n.data.trim()) continue;
        const r = document.createRange();
        r.selectNodeContents(n);
        out.push({ text: n.data.trim(), css: getComputedStyle(n.parentElement), box: r.getBoundingClientRect() });
      } else if (n.nodeType === Node.ELEMENT_NODE && seen(n) && !n.matches("button, select, input, p.hint, .frow, .hair")) {
        if (n.matches("svg")) out.push({ svg: n, box: n.getBoundingClientRect() });
        else if (n.matches("canvas")) out.push({ canvas: n, box: n.getBoundingClientRect() });
        else { if (n.tagName === "I") out.push({ swatch: getComputedStyle(n), box: n.getBoundingClientRect() }); walk(n); }
      }
    }
  };
  walk(body);
  return out;
}

/** -> canvas with the title, `lines` (filters and the like), the chart as it is shown now, and the source. */
export async function widgetImage(body, { title, lines, source }) {
  const page = getComputedStyle(document.documentElement), color = (name) => page.getPropertyValue(name).trim();
  const list = pieces(body);
  const x0 = body.getBoundingClientRect().left, y0 = Math.min(...list.map((p) => p.box.top));
  const left = Math.min(x0, ...list.map((p) => p.box.left)), right = Math.max(...list.map((p) => p.box.right));
  const width = Math.max(420, right - left) + 2 * PAD, tall = Math.max(...list.map((p) => p.box.bottom)) - y0;

  const out = el("canvas"), ctx = out.getContext("2d");
  const styles = { title: `700 20px ${FONT}`, line: `400 13px ${FONT}`, source: `400 12px ${FONT}` };
  const fold = (text, font) => { ctx.font = font; return wrap(ctx, text, width - 2 * PAD); };
  const head = fold(title, styles.title), sub = lines.filter(Boolean).flatMap((l) => fold(l, styles.line)), foot = fold(source, styles.source);
  const top = PAD + head.length * 26 + sub.length * 18 + 14, height = top + tall + 16 + foot.length * 17 + PAD - 6;
  out.width = Math.round(width * SCALE);
  out.height = Math.round(height * SCALE);
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = color("--surface");
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = "alphabetic";
  const write = (rows, y, step, font, ink) => { ctx.font = font; ctx.fillStyle = ink; rows.forEach((row, i) => ctx.fillText(row, PAD, y + i * step)); };
  write(head, PAD + 18, 26, styles.title, color("--text"));
  write(sub, PAD + head.length * 26 + 12, 18, styles.line, color("--text-2"));
  write(foot, top + tall + 16 + 12, 17, styles.source, color("--text-3"));

  for (const p of list) {
    const x = p.box.left - left + PAD, y = p.box.top - y0 + top, { width: w, height: h } = p.box;
    if (p.svg) ctx.drawImage(await svgImage(p.svg, w, h), x - BLEED, y - BLEED, w + 2 * BLEED, h + 2 * BLEED);
    else if (p.canvas) p.canvas.sharp(SCALE, () => ctx.drawImage(p.canvas, x, y, w, h));
    else if (p.text) {
      ctx.font = `${p.css.fontWeight} ${p.css.fontSize} ${p.css.fontFamily}`; ctx.fillStyle = p.css.color; ctx.textBaseline = "middle";
      ctx.fillText(p.text, x, y + h / 2 + 1);
    } else {
      const stops = p.swatch.backgroundImage.match(/rgba?\([^)]*\)/g);
      if (stops) { const g = ctx.createLinearGradient(x, 0, x + w, 0); stops.forEach((s, i) => g.addColorStop(i / Math.max(1, stops.length - 1), s)); ctx.fillStyle = g; }
      else ctx.fillStyle = p.swatch.backgroundColor;
      ctx.beginPath(); ctx.roundRect(x, y, w, h, Math.min(3, h / 2)); ctx.fill();
    }
  }
  return out;
}
