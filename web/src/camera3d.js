// Shared by the 3D charts: a small perspective camera for a 2D canvas (no WebGL, no library) and its mouse / touch / key controls.
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
export const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
/** Width inside the padding: a canvas must be drawn at the size it is shown, or the pointer misses its targets. */
export const innerWidthOf = (host) => { const c = getComputedStyle(host); return Math.max(220, Math.floor(host.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight))); };
const LENS = 2.4;                                                    // a long lens: upright things stay nearly upright

/** Orbits (tx, tz) on the ground; x = right, y = up, z = away. Returns [screen x, screen y, distance from the camera]. */
export function project(view, W, H, x, y, z) {
  const dx = x - view.tx, dz = z - view.tz;
  const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
  const right = dx * cy - dz * sy, ahead = dx * sy + dz * cy;
  const depth = Math.max(0.5, view.dist + ahead * cp - y * sp);
  const f = (LENS * H) / depth;
  return [W / 2 + right * f, H * 0.51 - (ahead * sp + y * cp) * f, depth];
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
export const str = (c) => `rgb(${c.join(",")})`;
/** Theme colours; `shade(t)` is the sequential scale as [r, g, b], starting where it still shows against the floor. */
export function themeColors() {
  const css = getComputedStyle(document.documentElement);
  const get = (n) => css.getPropertyValue(n).trim();
  const ramp = [0, 1, 2, 3].map((i) => rgb(get(`--seq-${i}`)));
  const shade = (t) => { const u = 0.4 + t * 2.6, i = Math.min(2, Math.floor(u)); return mix(ramp[i], ramp[i + 1], u - i); };
  return { floor: get("--surface-2"), line: get("--text-3"), grid: get("--line"), text: get("--text"), text2: get("--text-2"), halo: get("--surface"), accent: rgb(get("--series-2")), floorRgb: rgb(get("--surface-2")), loss: rgb(get("--loss")), shade };
}

export function makeCanvas(className, W, H) {
  let dpr = Math.min(2, devicePixelRatio || 1);
  const canvas = el("canvas", { className: `view3d ${className}`, tabIndex: 0, width: W * dpr, height: H * dpr });
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  canvas.setAttribute("role", "img");
  const ctx = canvas.getContext("2d");
  const clear = () => { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1; ctx.clearRect(0, 0, W, H); ctx.lineJoin = ctx.lineCap = "round"; };
  /** Paint at `k` pixels per point while `fn` copies the picture, then go back. Needs `canvas.paint`. */
  canvas.sharp = (k, fn) => {
    const usual = dpr, size = (d) => { dpr = d; canvas.width = W * d; canvas.height = H * d; canvas.paint(); };
    size(k);
    try { fn(); } finally { size(usual); }
  };
  return { canvas, ctx, clear };
}

export const trace = (ctx, pts) => { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); };
/** Is this projected quad turned towards the camera? (corners given counter-clockwise seen from outside) */
export const facing = ([a, b, c]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0;

/**
 * Drag = rotate, shift-drag = move, ctrl-wheel / pinch = zoom, arrow keys, + - 0. Plain scrolling still scrolls the page.
 * `hover(x, y, event)`, `leave()` and `tap(x, y, event)` get canvas coordinates. `state.view` is the camera, `home()` its start.
 */
export function orbit(canvas, { state, home, H, reach, draw, hover, leave, tap }) {
  const pointers = new Map();
  let moved = 0;
  const local = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const zoom = (k) => { state.view.dist = clamp(state.view.dist * k, 10, 220); };
  const pan = (dx, dy) => {
    const v = state.view, k = v.dist / (LENS * H), right = -dx * k, ahead = (dy * k) / Math.max(0.35, Math.sin(v.pitch));
    const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    v.tx = clamp(v.tx + right * c + ahead * s, -reach, reach);
    v.tz = clamp(v.tz - right * s + ahead * c, -reach, reach);
  };
  const rotate = (dx, dy) => { state.view.yaw += dx; state.view.pitch = clamp(state.view.pitch + dy, 0.2, Math.PI / 2); };
  canvas.onpointerdown = (e) => { canvas.setPointerCapture(e.pointerId); if (!pointers.size) moved = 0; pointers.set(e.pointerId, local(e)); };
  canvas.onpointermove = (e) => {
    const [x, y] = local(e), was = pointers.get(e.pointerId);
    if (!was) { hover(x, y, e); return; }
    const dx = x - was[0], dy = y - was[1];
    moved += Math.abs(dx) + Math.abs(dy);
    if (pointers.size === 2) {
      const other = [...pointers].find(([id]) => id !== e.pointerId)[1];
      zoom(Math.hypot(was[0] - other[0], was[1] - other[1]) / Math.max(1, Math.hypot(x - other[0], y - other[1])));
      pan(dx / 2, dy / 2);
    } else if (moved > 4) {
      leave();
      e.shiftKey ? pan(dx, dy) : rotate(dx * 0.006, dy * 0.006);
    }
    pointers.set(e.pointerId, [x, y]);
    draw();
  };
  canvas.onpointerup = (e) => {
    const tapped = pointers.size === 1 && moved <= 4;
    pointers.delete(e.pointerId);
    if (tapped) tap(...local(e), e);
  };
  canvas.onpointercancel = (e) => pointers.delete(e.pointerId);
  canvas.onpointerleave = leave;
  canvas.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault(); zoom(Math.exp(clamp(e.deltaY, -80, 80) * 0.004)); draw();
  }, { passive: false });
  const reset = () => (state.view = home());
  canvas.onkeydown = (e) => {
    const act = { ArrowLeft: () => rotate(-0.1, 0), ArrowRight: () => rotate(0.1, 0), ArrowUp: () => rotate(0, -0.08), ArrowDown: () => rotate(0, 0.08), "+": () => zoom(0.85), "=": () => zoom(0.85), "-": () => zoom(1.18), 0: reset }[e.key];
    if (act && !e.ctrlKey && !e.metaKey) { e.preventDefault(); act(); draw(); }
  };
  const button = (text, label, fn) => { const b = el("button", { type: "button", textContent: text, title: label, ariaLabel: label }); b.onclick = () => { fn(); draw(); }; return b; };
  return [button("+", "Zoom in", () => zoom(0.8)), button("−", "Zoom out", () => zoom(1.25)), button("Reset view", "Reset view", reset)];
}

/** Colour scale for the legend line. */
/** A chart keeps its camera when its box changes (full screen, rotated phone), but moves closer or further so it still fits. */
export function refit(S, home) {
  const fit = home().dist;
  if (S.fit && S.fit !== fit) S.view.dist = clamp((S.view.dist * fit) / S.fit, 10, 220);
  S.fit = fit;
}

export function rampSwatch(shade) {
  const bar = el("i", { className: "v3-ramp" });
  bar.style.background = `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map((t) => str(shade(t))).join(",")})`;
  return bar;
}
