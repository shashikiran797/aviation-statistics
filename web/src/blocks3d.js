// 3D blocks for any chart with two dimensions: they form a square floor, and the height of each block is the value.
// Month x fiscal year can also be drawn as a surface, where seasons show as ridges.
import { fmt, fmtFull, monthLabel, toDate } from "./format.js";
import { niceStep, monthsBetween } from "./race.js";
import { project, innerWidthOf, themeColors, makeCanvas, orbit, trace, facing, mix, str, el, clamp, rampSwatch, refit, FONT } from "./camera3d.js";

const HALF = 10, TALL = 8, TOPS = [8, 12, 20, 40];

export const canBlocks = (spec) => (spec.dimensions || []).length === 2 && !!spec.measures?.length;

/** Is this chart drawn as 3D blocks until the reader switches it off? Yes for every two-dimension chart, except tables, other 3D
 *  shapes, load factors (nearly all around 80%, so the blocks would look alike), and charts whose flat type was picked in the builder (`flat`). `own` is the chart type the spec asks for. */
export const startsIn3d = (widget, own) => canBlocks(widget.spec) && !widget.flat && !/load_factor$/.test(widget.spec.measures[0]) && !["table", "surface3d", "map3d", "quadrant", "treemap"].includes(own);

/** A surface joins neighbours, so both directions must be a real sequence and every pair must exist: month x fiscal year. */
export const canSurface = (spec) => canBlocks(spec) && ["fy", "month"].every((d) => spec.dimensions.includes(d));

/**
 * Chart rows -> { xs, zs, cells, max, hidden }. Time-like dimensions keep their natural order and all their values; other dimensions
 * are ranked by total size (a big loss counts like a big profit) and cut to the largest `top`. Each axis item is { key, name, i }; a cell without data is left out, not zero.
 */
export function blockGrid(spec, rows, catalog, measure, top = 12) {
  let hidden = 0;
  const axis = (d) => {
    const dim = catalog.dimensions[d], time = dim.kind === "time";
    const key = (r) => (time ? +toDate(r[d]) : String(r[d]));
    const total = new Map();
    for (const r of rows) if (r[measure] !== null && r[measure] !== undefined) total.set(key(r), (total.get(key(r)) || 0) + Math.abs(r[measure]));
    let keys = [...total.keys()];
    if (time) { keys.sort((a, b) => a - b); if (keys.length) keys = monthsBetween(keys[0], keys.at(-1)); }   // a missing month stays a gap
    else if (dim.ordered) keys.sort((a, b) => dim.values.indexOf(a) - dim.values.indexOf(b));
    else {
      keys.sort((a, b) => total.get(b) - total.get(a) || (a < b ? -1 : 1));
      hidden += Math.max(0, keys.length - top);
      keys = keys.slice(0, top);
    }
    const items = keys.map((k, i) => ({ key: k, name: time ? monthLabel(k) : k, i }));
    return { items, at: new Map(items.map((x) => [x.key, x])), key };
  };
  const [X, Z] = spec.dimensions.map(axis);
  const cells = [];
  for (const r of rows) {
    const x = X.at.get(X.key(r)), z = Z.at.get(Z.key(r)), value = r[measure];
    if (x && z && value !== null && value !== undefined) cells.push({ x, z, value });
  }
  return { xs: X.items, zs: Z.items, cells, max: Math.max(0, ...cells.map((c) => Math.abs(c.value))), losses: cells.some((c) => c.value < 0), hidden };
}

const inside = (px, py, pts) => {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};

const far = (items, pos, cam) => [...items].sort((a, b) => Math.abs(pos(b.i) - cam) - Math.abs(pos(a.i) - cam));
const states = new WeakMap();                                        // spec -> camera and choices, so a filter change keeps the view

export function renderBlocks(host, { spec, rows, catalog, onPick, showTip, hideTip, room }) {
  const W = innerWidthOf(host), H = room ? Math.max(260, room - 130) : Math.round(W < 600 ? W * 0.72 : clamp(W * 0.5, 380, 640));   // room: full screen, less the controls and notes
  const home = () => ({ yaw: 0.6, pitch: 0.55, dist: Math.max(64, (94 * H) / W), tx: 0, tz: 0 });
  if (!states.has(spec)) states.set(spec, { view: home(), top: 12, measure: spec.measures[0], shape: spec.viz === "surface3d" ? "surface" : "blocks" });
  const S = states.get(spec);
  refit(S, home);
  if (!spec.measures.includes(S.measure)) S.measure = spec.measures[0];
  const [d0] = spec.dimensions;
  const ranked = spec.dimensions.filter((d) => !catalog.dimensions[d].ordered && catalog.dimensions[d].kind !== "time");
  const C = themeColors();
  const { canvas, ctx, clear } = makeCanvas("blocks3d", W, H);

  const option = (value, textContent) => el("option", { value, textContent });
  const measureSel = el("select", { ariaLabel: "Measure", className: "b3-measure" }, ...spec.measures.map((m) => option(m, catalog.measures[m].label)));
  measureSel.value = S.measure;
  measureSel.hidden = spec.measures.length < 2;
  const topSel = el("select", { ariaLabel: "How many to show", className: "b3-top" }, ...TOPS.map((n) => option(n, ranked.length > 1 ? `Top ${n} × ${n}` : `Top ${n}`)));
  topSel.value = S.top;
  topSel.hidden = !ranked.some((d) => new Set(rows.map((r) => r[d])).size > TOPS[0]);   // nothing to cut
  const shapeSel = el("select", { ariaLabel: "Shape", className: "b3-shape" }, option("blocks", "Blocks"), option("surface", "Surface"));
  shapeSel.value = S.shape;
  shapeSel.hidden = !canSurface(spec);
  const info = el("p", { className: "hint b3-info" });
  const legend = el("div", { className: "v3-legend" });

  let grid, cellAt, hot = null, queued = false, drawn = [];
  const posX = (i) => -HALF + ((i + 0.5) * 2 * HALF) / grid.xs.length;
  const posZ = (i) => HALF - ((i + 0.5) * 2 * HALF) / grid.zs.length;       // first item at the back, like reading a table downwards
  const shade = (value) => {                                                  // losses rise like gains, in red: below the floor they would be hidden
    const t = grid.max ? Math.abs(value) / grid.max : 0;
    return value < 0 ? mix(C.floorRgb, C.loss, 0.45 + 0.55 * t) : C.shade(t);
  };
  const M = () => catalog.measures[S.measure];
  const suffix = () => (M().unit === "%" ? "%" : "");

  function load() {
    grid = blockGrid(spec, rows, catalog, S.measure, S.top);
    cellAt = new Map(grid.cells.map((c) => [`${c.x.i},${c.z.i}`, c]));
    hot = null;
    const [a, b] = spec.dimensions.map((d) => catalog.dimensions[d].label);
    info.textContent = !grid.cells.length ? `No ${M().label.toLowerCase()} published for these filters.`
      : `Floor: ${a} × ${b}. Height: ${M().label}${grid.losses ? " (red = below zero, so a tall red block is a big loss)" : ""}. ${S.shape === "surface" ? "Holes" : "Empty squares"} have no data.${grid.hidden ? " Only the largest are shown." : ""} Drag to rotate, shift-drag to move, Ctrl + scroll to zoom.`;
    legend.replaceChildren(...(grid.cells.length ? [el("span", {}, document.createTextNode(M().label), rampSwatch(C.shade), document.createTextNode(`up to ${fmt(grid.max, M().format)}`)), ...(grid.losses ? [el("span", {}, rampSwatch((t) => shade(-t * grid.max)), document.createTextNode("below zero"))] : [])] : []));
    const best = [...grid.cells].sort((p, q) => q.value - p.value).slice(0, 5).map((c) => `${c.x.name}, ${c.z.name} ${fmt(c.value, M().format)}`);
    canvas.setAttribute("aria-label", `3D ${S.shape}. ${M().label} by ${a} and ${b}. Largest: ${best.join("; ")}. Use the table view for all values.`);
    draw();
  }

  function paint() {
    queued = false;
    drawn = [];
    clear();
    if (!grid.cells.length) return;
    const P = (x, y, z) => project(S.view, W, H, x, y - 2.5, z);          // lowered so floor and blocks together are centred
    const v = S.view, back = v.dist * Math.cos(v.pitch);
    const camX = v.tx - back * Math.sin(v.yaw), camZ = v.tz - back * Math.cos(v.yaw);
    const nearX = camX < 0 ? -HALF : HALF, nearZ = camZ < 0 ? -HALF : HALF;
    const stepX = (2 * HALF) / grid.xs.length, stepZ = (2 * HALF) / grid.zs.length;

    trace(ctx, [P(-HALF, 0, -HALF), P(HALF, 0, -HALF), P(HALF, 0, HALF), P(-HALF, 0, HALF)]);
    ctx.closePath(); ctx.fillStyle = C.floor; ctx.fill();
    ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
    const line = (a, b) => { trace(ctx, [a, b]); ctx.stroke(); };
    if (grid.xs.length <= 60) for (let i = 0; i <= grid.xs.length; i++) line(P(-HALF + i * stepX, 0, -HALF), P(-HALF + i * stepX, 0, HALF));
    if (grid.zs.length <= 60) for (let i = 0; i <= grid.zs.length; i++) line(P(-HALF, 0, -HALF + i * stepZ), P(HALF, 0, -HALF + i * stepZ));

    // value scale on the two walls behind the blocks
    const scale = grid.max ? TALL / grid.max : 0, step = niceStep(grid.max || 1);
    const ends = [P(nearX, 0, -nearZ), P(-nearX, 0, nearZ)], leftEnd = ends[0][0] < ends[1][0] ? [nearX, -nearZ] : [-nearX, nearZ];
    ctx.font = `11px ${FONT}`; ctx.textBaseline = "middle"; ctx.textAlign = "right"; ctx.fillStyle = C.text2;
    for (let t = step; grid.max && t <= grid.max * 1.001; t += step) {
      trace(ctx, [P(nearX, t * scale, -nearZ), P(-nearX, t * scale, -nearZ), P(-nearX, t * scale, nearZ)]); ctx.stroke();
      const p = P(leftEnd[0], t * scale, leftEnd[1]);
      ctx.fillText(fmt(t, M().format), p[0] - 6, p[1]);
    }

    if (S.shape === "surface") paintSurface(P, scale, camX, camZ);
    else paintBlocks(P, scale, camX, camZ, stepX, stepZ);

    // names along the two edges nearest the camera; those that would overlap are skipped, the hovered pair always shows
    const boxes = [];
    const names = (items, at, active) => {
      for (const it of [...items].sort((a, b) => (b === active) - (a === active))) {
        const p = P(...at(it.i, 0.5)), q = P(...at(it.i, 1.5)), dir = q[0] - p[0];
        ctx.font = `${it === active ? 700 : 400} 12px ${FONT}`;
        const w = ctx.measureText(it.name).width, align = Math.abs(dir) < 4 ? 0.5 : dir < 0 ? 1 : 0;
        const x = clamp(p[0] - w * align, 2, Math.max(2, W - w - 2)), y = clamp(p[1] + 4, 8, H - 8);
        if (boxes.some((b) => x < b[0] + b[2] + 4 && b[0] < x + w + 4 && Math.abs(b[1] - y) < 13)) continue;
        boxes.push([x, y, w]);
        ctx.textAlign = "left"; ctx.lineWidth = 3; ctx.strokeStyle = C.halo; ctx.strokeText(it.name, x, y);
        ctx.fillStyle = it === active ? C.text : C.text2; ctx.fillText(it.name, x, y);
      }
    };
    const sx = Math.sign(nearX), sz = Math.sign(nearZ);
    names(grid.xs, (i, o) => [posX(i), 0, nearZ + sz * o], hot?.x);
    names(grid.zs, (i, o) => [nearX + sx * o, 0, posZ(i)], hot?.z);
  }

  function paintBlocks(P, scale, camX, camZ, stepX, stepZ) {
    // far rows first: on a grid, ordering each axis by its distance from the camera is enough to hide what is behind
    const zs = far(grid.zs, posZ, camZ), rx = stepX * 0.39, rz = stepZ * 0.39;
    for (const x of far(grid.xs, posX, camX)) for (const z of zs) {
      const c = cellAt.get(`${x.i},${z.i}`);
      if (!c) continue;
      const cx = posX(x.i), cz = posZ(z.i), h = Math.max(0.03, Math.abs(c.value) * scale);
      const corner = [[-rx, -rz], [rx, -rz], [rx, rz], [-rx, rz]];
      const low = corner.map(([a, b]) => P(cx + a, 0, cz + b)), top = corner.map(([a, b]) => P(cx + a, h, cz + b));
      const base = c === hot ? C.accent : shade(c.value);
      const faces = [];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4, quad = [low[i], low[j], top[j], top[i]];
        if (facing(quad)) faces.push([quad, i % 2 ? 0.34 : 0.18]);
      }
      faces.push([top, 0]);
      for (const [quad, dark] of faces) {
        trace(ctx, quad); ctx.closePath();
        ctx.fillStyle = ctx.strokeStyle = str(mix(base, [0, 0, 0], dark));
        ctx.lineWidth = 0.5; ctx.fill(); ctx.stroke();
      }
      c.top = P(cx, h, cz);
      drawn.push([[c], faces.map((f) => f[0])]);
    }
  }

  /** One patch per four neighbouring values (three at the edge of the data); values with no neighbours stay visible as dots. */
  function paintSurface(P, scale, camX, camZ) {
    for (const c of grid.cells) { c.top = P(posX(c.x.i), c.value * scale, posZ(c.z.i)); c.joined = false; }
    const patches = (items) => items.slice(0, -1);
    for (const x of far(patches(grid.xs), (i) => posX(i + 0.5), camX)) for (const z of far(patches(grid.zs), (i) => posZ(i + 0.5), camZ)) {
      const around = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => cellAt.get(`${x.i + a},${z.i + b}`)).filter(Boolean);
      if (around.length < 3) continue;
      const quad = around.map((c) => c.top), mean = around.reduce((sum, c) => sum + c.value, 0) / around.length;
      around.forEach((c) => (c.joined = true));
      trace(ctx, quad); ctx.closePath();
      ctx.fillStyle = str(C.shade(grid.max ? mean / grid.max : 0)); ctx.fill();
      ctx.strokeStyle = C.halo; ctx.lineWidth = 0.8; ctx.stroke();
      drawn.push([around, [quad]]);
    }
    const dot = (c, color, r) => { ctx.beginPath(); ctx.arc(c.top[0], c.top[1], r, 0, 2 * Math.PI); ctx.fillStyle = color; ctx.fill(); };
    for (const c of grid.cells) if (!c.joined) dot(c, str(C.shade(grid.max ? c.value / grid.max : 0)), 3);
    if (hot) {
      trace(ctx, [P(posX(hot.x.i), 0, posZ(hot.z.i)), hot.top]); ctx.strokeStyle = str(C.accent); ctx.lineWidth = 1.5; ctx.stroke();
      dot(hot, C.halo, 6); dot(hot, str(C.accent), 4.5);
    }
  }
  function draw() { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; if (canvas.isConnected) paint(); }); } }

  /** The value under the pointer: the front-most block or patch (then its nearest corner), else a lone dot close by. */
  const pick = (px, py) => {
    const near = (cells) => cells.map((c) => [Math.hypot(c.top[0] - px, c.top[1] - py), c]).sort((a, b) => a[0] - b[0])[0];
    const hit = drawn.findLast(([, faces]) => faces.some((f) => inside(px, py, f)));
    if (hit) return near(hit[0])[1];
    const lone = S.shape === "surface" && near(grid.cells.filter((c) => c.top));
    return lone && lone[0] < 10 ? lone[1] : null;
  };
  const clickable = onPick && catalog.dimensions[d0].kind !== "time";
  function hover(x, y, e) {
    const c = pick(x, y);
    if (c !== hot) { hot = c; canvas.style.cursor = c && clickable ? "pointer" : "grab"; draw(); }
    if (!c) { hideTip(); return; }
    showTip(el("div", {}, el("div", { className: "th", textContent: `${c.x.name} · ${c.z.name}` }),
      el("div", { className: "tr" }, el("span", { className: "tl", textContent: M().label }), el("b", { textContent: fmtFull(c.value) + suffix() }))), e.clientX, e.clientY);
  }
  const controls = orbit(canvas, {
    state: S, home, H, reach: HALF, draw, hover,
    leave: () => { hideTip(); if (hot) { hot = null; draw(); } },
    // a mouse click filters by the first dimension, as bars do; on touch, where nothing hovers, a tap shows the numbers
    tap: (x, y, e) => { const c = pick(x, y); if (c && clickable && e.pointerType === "mouse") { hideTip(); onPick(d0, c.x.key); } else hover(x, y, e); },
  });
  measureSel.onchange = () => { S.measure = measureSel.value; load(); };
  shapeSel.onchange = () => { S.shape = shapeSel.value; load(); };
  topSel.onchange = () => { S.top = Number(topSel.value); load(); };
  host.append(el("div", { className: "frow" }, measureSel, shapeSel, topSel, ...controls), canvas, legend, info);
  canvas.paint = paint;
  canvas.inspect = () => ({ cells: grid.cells, xs: grid.xs, zs: grid.zs, view: S.view });   // test hook
  load();
}
