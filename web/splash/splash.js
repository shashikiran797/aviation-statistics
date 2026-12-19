// Loading screen ("splash"). A classic script, not a module: it must draw before the app, Plot and DuckDB have loaded.
//
// The page calls  window.splash.stage(n) / .bytes(loaded, total) / .done() / .fail(message)  (see src/app.js).
// The controller here owns the progress, text and timing; what is drawn is a *scene*, chosen per theme:
//
//   * Restyle the default scene with CSS custom properties on #splash in your theme.css (all optional):
//       --splash-bg --splash-land --splash-coast --splash-route --splash-city --splash-plane --splash-label
//       --splash-glow (on|off|auto: auto glows on dark colour schemes)
//   * Or draw something else: set  --splash-scene: <name>  on #splash and add themes/<theme id>/splash.js that calls
//       SplashScenes.register("<name>", (ctx) => scene)
//     ctx = { root, host, data, reduced, color(name), routes(options) }. A scene is
//       { progress(p /* 0..1 */), finish() /* -> Promise, resolves when ready to fade */, fail(), destroy() }.
//     ctx.routes(options) builds the default route map, so a theme can decorate it instead of starting from scratch
//     options (all optional): area(w, h) -> {x, y, w, h} where to fit the map; under(g, t, view, state) draws before the
//     map; land(g, t, view, state) fills the land (the outline is the current path); decorate(g, t, view, state) draws
//     after it; labels, planes: how many city labels / planes in the air. state = {shown, total, progress, failed,
//     routes, revealedAt}. Every theme has one: see themes/<id>/splash.js.
//   * Preview without loading the app: index.html?splash=demo (simulated load; stays on screen), ?splash=demo&fail=1 for the error state.
(function () {
  "use strict";
  var root = document.getElementById("splash");
  if (!root) return;
  var $ = function (id) { return document.getElementById(id); };
  var status = $("sp-status"), pctEl = $("sp-pct"), fill = $("sp-fill"), tip = $("sp-tip"), ticker = $("sp-route"), host = $("sp-scene");
  var params = new URLSearchParams(location.search), demo = params.get("splash") === "demo";
  var reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var data = window.SPLASH_DATA || { places: {}, routes: [], outline: [] };

  // ---------- scene registry
  var scenes = {};
  window.SplashScenes = { register: function (id, factory) { scenes[id] = factory; }, get: function (id) { return scenes[id]; } };

  // Resolve a CSS custom property on #splash to a colour canvas understands (handles var(), color-mix(), etc.).
  var probe = document.createElement("i");
  probe.style.display = "none";
  root.appendChild(probe);
  function color(name, fallback) {
    probe.style.color = "";
    probe.style.color = "var(--splash-" + name + (fallback ? "," + fallback : "") + ")";
    return getComputedStyle(probe).color;
  }
  function prop(name) { return getComputedStyle(root).getPropertyValue("--splash-" + name).trim().replace(/^["']|["']$/g, ""); }

  // ---------- the default scene: India's busiest routes light up as the app loads
  function routes(ctx, opt) {
    opt = opt || {};
    var cv = document.createElement("canvas"), g = cv.getContext("2d");
    ctx.host.appendChild(cv);
    var P = ctx.data.places, R = ctx.data.routes, N = R.length, maxPax = N ? R[0][2] : 1;
    var lat0 = Math.cos(22 * Math.PI / 180);
    var view = { w: 0, h: 0, dpr: 1, xy: null, scale: 1 };
    var col = {}, glow = false;
    function readColors() {
      ["bg", "land", "coast", "route", "city", "plane", "label", "fail"].forEach(function (k) { col[k] = ctx.color(k); });
      var gl = prop("glow");
      glow = gl === "on" || (gl !== "off" && /dark/.test(getComputedStyle(document.documentElement).colorScheme));
    }
    // routes: precomputed polylines along a curved arc
    var paths = [], cityPax = {};
    R.forEach(function (r) { cityPax[r[0]] = (cityPax[r[0]] || 0) + r[2]; cityPax[r[1]] = (cityPax[r[1]] || 0) + r[2]; });
    var cities = Object.keys(cityPax).sort(function (a, b) { return cityPax[b] - cityPax[a]; });
    var labelled = {};
    cities.slice(0, opt.labels == null ? 9 : opt.labels).forEach(function (c) { labelled[c] = 1; });
    var maxCity = cityPax[cities[0]] || 1;
    function layout() {
      var r = ctx.host.getBoundingClientRect();
      view.dpr = Math.min(window.devicePixelRatio || 1, 2);
      view.w = r.width; view.h = r.height;
      cv.width = Math.round(r.width * view.dpr); cv.height = Math.round(r.height * view.dpr);
      cv.style.width = r.width + "px"; cv.style.height = r.height + "px";
      var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      ctx.data.outline.forEach(function (ring) { ring.forEach(function (p) { var x = p[0] * lat0, y = -p[1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }); });
      var A = opt.area ? opt.area(r.width, r.height) : { x: 0, y: 0, w: r.width, h: r.height };
      view.area = A;
      var pad = Math.min(A.w, A.h) * 0.06, s = Math.min((A.w - 2 * pad) / (x1 - x0), (A.h - 2 * pad) / (y1 - y0));
      var ox = A.x + (A.w - (x1 - x0) * s) / 2 - x0 * s, oy = A.y + (A.h - (y1 - y0) * s) / 2 - y0 * s;
      view.scale = s;
      view.xy = function (p) { return [p[0] * lat0 * s + ox, -p[1] * s + oy]; };
      paths = R.map(function (rt, i) {
        var a = view.xy(P[rt[0]]), b = view.xy(P[rt[1]]), dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
        var sgn = (i % 2 ? 1 : -1), c = [(a[0] + b[0]) / 2 + sgn * dy * 0.2, (a[1] + b[1]) / 2 - sgn * dx * 0.2];
        var pts = [];
        for (var k = 0; k <= 40; k++) { var t = k / 40, u = 1 - t; pts.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]); }
        var w = Math.sqrt(rt[2] / maxPax);
        return { pts: pts, len: len, w: 0.5 + 2.2 * w, alpha: 0.22 + 0.6 * w, a: rt[0], b: rt[1], pax: rt[2] };
      });
    }
    function outline() {
      g.beginPath();
      ctx.data.outline.forEach(function (ring) { ring.forEach(function (p, i) { var q = view.xy(p); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); g.closePath(); });
    }
    function stroke(pts, from, to) {
      var n = pts.length - 1, i0 = Math.max(0, Math.floor(from * n)), i1 = Math.min(n, Math.ceil(to * n));
      if (i1 <= i0) return;
      g.beginPath(); g.moveTo(pts[i0][0], pts[i0][1]);
      for (var i = i0 + 1; i <= i1; i++) g.lineTo(pts[i][0], pts[i][1]);
      g.stroke();
    }
    function at(pts, t) { var n = pts.length - 1, f = Math.max(0, Math.min(n - 1e-6, t * n)), i = Math.floor(f), u = f - i; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * u, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u, Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0])]; }
    function plane(x, y, ang, s) {
      g.save(); g.translate(x, y); g.rotate(ang); g.scale(s, s);
      g.beginPath();
      g.moveTo(1, 0); g.lineTo(0.15, -0.12); g.lineTo(-0.15, -0.95); g.lineTo(-0.38, -0.95); g.lineTo(-0.22, -0.12); g.lineTo(-0.7, -0.1);
      g.lineTo(-0.88, -0.42); g.lineTo(-1, -0.42); g.lineTo(-0.92, 0); g.lineTo(-1, 0.42); g.lineTo(-0.88, 0.42); g.lineTo(-0.7, 0.1);
      g.lineTo(-0.22, 0.12); g.lineTo(-0.38, 0.95); g.lineTo(-0.15, 0.95); g.lineTo(0.15, 0.12); g.closePath();
      g.fill(); g.restore();
    }
    var ease = function (t) { return t < 0 ? 0 : t > 1 ? 1 : 1 - Math.pow(1 - t, 3); };
    var t0 = performance.now(), target = 0, shown = [], lit = {}, planes = [], nextPlane = 0, failed = 0, finishing = null, flash = 0, raf = 0, lastTick = 0;
    var DRAW = reduced ? 1 : 750, GAP = reduced ? 0 : 55;
    function reveal(now) {
      var want = Math.min(N, Math.ceil(target * N));
      var last = shown.length ? shown[shown.length - 1] : now - GAP;
      // time-based, not one per frame, so a slow device still finishes on time; late routes are back-dated a little
      while (shown.length < want && (last + GAP <= now || reduced)) {
        last = reduced ? now : Math.max(last + GAP, now - 250);
        shown.push(last);
        var p = paths[shown.length - 1];
        [p.a, p.b].forEach(function (c) { if (!lit[c]) lit[c] = now; });
        if (opt.onRoute) opt.onRoute(R[shown.length - 1], shown.length - 1);
      }
    }
    function frame(now) {
      raf = requestAnimationFrame(frame);
      if (!view.xy) return;
      reveal(now);
      var t = now - t0, W = view.w, H = view.h;
      g.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      g.globalCompositeOperation = "source-over";
      var state = { shown: shown.length, total: N, progress: target, failed: !!failed, routes: R, revealedAt: shown };
      if (opt.under) { g.save(); opt.under(g, now, view, state); g.restore(); }
      if (opt.land) { g.save(); outline(); opt.land(g, now, view, state); g.restore(); }
      // land, drawn in over the first second
      var o = ease(t / 900);
      g.globalAlpha = o; g.fillStyle = col.land; outline(); if (!opt.land) g.fill();
      g.globalAlpha = 1; g.strokeStyle = col.coast; g.lineWidth = 1; g.setLineDash([2400 * o, 2400]); g.stroke(); g.setLineDash([]);
      if (glow) g.globalCompositeOperation = "lighter";
      var failK = failed ? Math.min(1, (now - failed) / 600) : 0;
      // routes
      g.lineCap = "round";
      for (var i = 0; i < shown.length; i++) {
        var p = paths[i], d = ease((now - shown[i]) / DRAW);
        g.strokeStyle = failK ? col.fail : col.route;
        g.globalAlpha = p.alpha * (glow ? 0.7 : 1) * (1 - 0.5 * failK) * (1 + flash * 0.8);
        if (glow) { var a0 = g.globalAlpha; g.globalAlpha = a0 * (0.18 + 0.2 * flash); g.lineWidth = p.w * 4 + 2; stroke(p.pts, 0, d); g.globalAlpha = a0; }
        g.lineWidth = p.w;
        stroke(p.pts, 0, d);
        if (d < 1 && !reduced) { var h = at(p.pts, d); g.globalAlpha = 1; g.fillStyle = col.city; g.beginPath(); g.arc(h[0], h[1], 1.4 + p.w * 0.5, 0, 7); g.fill(); }
      }
      // cities
      cities.forEach(function (c) {
        if (!lit[c]) return;
        var q = view.xy(P[c]), k = ease((now - lit[c]) / 500), r = 1.6 + 3.2 * Math.sqrt(cityPax[c] / maxCity);
        if (!reduced && k < 1) { g.globalAlpha = 0.7 * (1 - k); g.strokeStyle = col.city; g.lineWidth = 1.5; g.beginPath(); g.arc(q[0], q[1], r + 16 * k, 0, 7); g.stroke(); }
        g.globalAlpha = k; g.fillStyle = failK ? col.fail : col.city;
        if (glow) { g.globalAlpha = k * 0.25; g.beginPath(); g.arc(q[0], q[1], r * 2.6, 0, 7); g.fill(); g.globalAlpha = k; }
        g.beginPath(); g.arc(q[0], q[1], r, 0, 7); g.fill();
      });
      g.globalCompositeOperation = "source-over";
      // planes
      if (!reduced && !failed) {
        var ready = 0; for (var j = 0; j < shown.length; j++) if (now - shown[j] > DRAW) ready = j + 1;
        if (ready && now > nextPlane && planes.length < (opt.planes || 14)) {
          var pick = Math.floor(Math.pow(Math.random(), 1.7) * ready), pp = paths[pick];
          planes.push({ p: pp, s: now, dur: 1500 + pp.len * 9, back: Math.random() < 0.5 });
          nextPlane = now + 120 + Math.random() * 200;
        }
      }
      planes = planes.filter(function (pl) {
        var u = (now - pl.s) / pl.dur; if (u >= 1) return false;
        var e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2, pos = pl.back ? 1 - e : e;
        var fade = Math.min(1, u * 8, (1 - u) * 8) * (failed ? Math.max(0, 1 - (now - failed) / 400) : 1);
        g.strokeStyle = col.plane; g.lineWidth = 1.2;
        for (var k = 0; k < 6; k++) { g.globalAlpha = fade * 0.12 * (6 - k) / 6; stroke(pl.p.pts, pl.back ? pos + k * 0.02 : pos - (k + 1) * 0.02, pl.back ? pos + (k + 1) * 0.02 : pos - k * 0.02); }
        var h = at(pl.p.pts, pos);
        g.globalAlpha = fade; g.fillStyle = col.plane;
        plane(h[0], h[1], h[2] + (pl.back ? Math.PI : 0), 5.5);
        return true;
      });
      // labels
      g.globalAlpha = 1; g.font = opt.font || "600 11px system-ui,-apple-system,Segoe UI,Roboto,sans-serif"; g.textBaseline = "middle"; g.fillStyle = col.label;
      var boxes = [];
      cities.forEach(function (c) {
        if (!labelled[c] || !lit[c]) return;
        var q = view.xy(P[c]), k = ease((now - lit[c] - 200) / 500); if (k <= 0) return;
        var name = c.replace(/ \(.*\)$/, ""), tw = g.measureText(name).width;
        // try right, then left; drop the label when both would overlap a busier city's label
        var spots = q[0] < view.w * 0.62 ? [1, -1] : [-1, 1], placed = null;
        for (var s = 0; s < 2 && !placed; s++) {
          var x = spots[s] > 0 ? q[0] + 8 : q[0] - 8 - tw, b = [x - 2, q[1] - 8, x + tw + 2, q[1] + 8];
          if (!boxes.some(function (o) { return b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]; })) placed = b;
        }
        if (!placed) return;
        boxes.push(placed);
        g.globalAlpha = k; g.textAlign = "left"; g.fillText(name, placed[0] + 2, q[1]);
      });
      g.globalAlpha = 1;
      if (opt.decorate) { g.save(); opt.decorate(g, now, view, state); g.restore(); }
      if (flash) flash = Math.max(0, flash - 0.03);
      if (finishing && shown.length === N && now - shown[N - 1] > DRAW) { var f = finishing; finishing = null; flash = 1; setTimeout(f, reduced ? 0 : 350); }
    }
    readColors(); layout();
    // the text panel below can grow (a wrapped line), so follow the host's own size, not just the window's
    var ro = window.ResizeObserver ? new ResizeObserver(function () { layout(); }) : null;
    if (ro) ro.observe(ctx.host); else addEventListener("resize", layout);
    raf = requestAnimationFrame(frame);
    return {
      progress: function (p) { target = Math.max(target, p); },
      finish: function () { target = 1; GAP = Math.min(GAP, 12); return new Promise(function (res) { finishing = res; }); },
      fail: function () { failed = performance.now(); },
      restyle: readColors,
      destroy: function () { cancelAnimationFrame(raf); if (ro) ro.disconnect(); else removeEventListener("resize", layout); cv.remove(); },
    };
  }
  window.SplashScenes.register("routes", function (ctx) { return ctx.routes(); });

  // ---------- controller
  var pct = 0, stageN = 0, finished = false, failedMsg = null, scene = null, lastBytes = null, t0 = Date.now();
  var STAGE = [[0, 0.08], [0.08, 0.14], [0.14, 0.9], [0.9, 0.97]];
  var LABEL = ["Boarding · loading charts and the query engine", "Taxiing · reading the data catalogue", "Climbing · starting the in-browser database", "Final approach · drawing your dashboard"];
  var mb = function (b) { return (b / 1048576).toFixed(1); };
  function set(p) {
    pct = Math.max(pct, Math.min(1, p));
    fill.style.width = (pct * 100).toFixed(1) + "%";
    pctEl.textContent = Math.round(pct * 100) + "%";
    if (scene) scene.progress(pct);
  }
  function text() {
    var s = LABEL[Math.min(stageN, 3)];
    if (stageN === 2 && lastBytes && lastBytes[1]) s = "Climbing · downloading the query engine, " + mb(lastBytes[0]) + " of " + mb(lastBytes[1]) + " MB";
    status.textContent = s;
  }
  // Between real signals, creep toward the end of the current stage so the screen never looks stuck.
  var creep = setInterval(function () { if (finished || failedMsg) return; var s = STAGE[Math.min(stageN, 3)]; if (!(stageN === 2 && lastBytes)) set(pct + (s[1] - 0.01 - pct) * 0.04); }, 250);

  var fmt = function (n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + " million" : Math.round(n / 1e3) + " thousand"; };
  var tickAt = 0, tickQ = null;
  function tick(r) {
    tickQ = r;
    if (Date.now() - tickAt < 650) return;
    tickAt = Date.now();
    ticker.textContent = r[0].replace(/ \(.*\)$/, "") + " ⇄ " + r[1].replace(/ \(.*\)$/, "") + " · " + fmt(r[2]) + " passengers";
    tickQ = null;
  }
  setInterval(function () { if (tickQ) tick(tickQ); }, 300);

  var facts = ["Every chart you see is computed on your device, not on a server.", "Fiscal years run April to March, so FY2024-25 ends in March 2025.", "International flights were suspended Mar 2020 to Mar 2022, so those months show as real gaps.", "Passenger load factor is recomputed from sums, never averaged across months.", "Route traffic covers over 1,600 domestic city pairs.", "Click a bar or legend entry to cross-filter every other chart.", "Press the SQL button on any widget to see exactly what produced it."];
  var fi = Math.floor(Math.random() * facts.length);
  function showTip() { tip.style.opacity = 0; setTimeout(function () { tip.textContent = "Did you know? " + facts[fi++ % facts.length]; tip.style.opacity = 1; }, 300); }
  showTip(); var tipT = setInterval(showTip, 5000);
  $("sp-period").textContent = data.period ? "Busiest domestic routes, " + data.period : "";

  function startScene() {
    if (stopped) return;
    var id = prop("scene") || "routes", factory = scenes[id] || scenes.routes;
    var ctx = { root: root, host: host, data: data, reduced: reduced, color: color, routes: function (o) { var u = o || {}, onRoute = u.onRoute; u.onRoute = function (r, i) { tick(r); if (onRoute) onRoute(r, i); }; return routes(ctx, u); } };
    try { scene = factory(ctx); } catch (e) { console.warn("splash scene " + id + " failed, using the default", e); scene = ctx.routes(); }
    scene.progress(pct);
    if (failedMsg) scene.fail();
    if (finished) finishNow();
  }
  // Theme stylesheets are added by a script in <head>, so they may still be loading: wait for one, then pick the scene.
  function whenStyled(cb) {
    var link = document.getElementById("skin-css");
    if (!link || link.sheet) return cb();
    var go = function () { if (go) { go = null; cb(); } };
    link.addEventListener("load", function () { go && go(); }); link.addEventListener("error", function () { go && go(); });
    setTimeout(function () { go && go(); }, 800);
  }
  whenStyled(function () {
    var id = prop("scene"), skin = document.documentElement.dataset.skin;
    if (!id || scenes[id] || !skin) return startScene();
    var s = document.createElement("script"), done = false, go = function () { if (!done) { done = true; startScene(); } };
    s.src = "themes/" + skin + "/splash.js"; s.onload = s.onerror = go; setTimeout(go, 1200);
    document.head.appendChild(s);
  });

  var stopped = false;
  function stop() { stopped = true; if (scene) scene.destroy(); root.remove(); }
  function finishNow() {
    if (!scene || stopped) return;
    var min = Math.max(0, 900 - (Date.now() - t0));
    Promise.all([scene.finish(), new Promise(function (r) { setTimeout(r, min); })]).then(function () {
      if (demo) return;
      root.classList.add("done");
      setTimeout(stop, 700);
    });
  }
  var api = {
    stage: function (n) { stageN = n; set(STAGE[Math.min(n, 3)][0]); text(); },
    bytes: function (loaded, total) { if (!total) return; lastBytes = [loaded, total]; var s = STAGE[2]; set(s[0] + (s[1] - s[0]) * 0.92 * loaded / total); text(); },
    done: function (opt) {
      if (finished || failedMsg) return;
      finished = true; clearInterval(creep); clearInterval(tipT); set(1); status.textContent = "Landed · welcome aboard";
      if (navigator.webdriver && !demo) { stop(); return; }  // e2e tests: no fade to wait for
      // the charts are already there: fade now rather than hold them back while the animation completes
      if (opt && opt.quick) { root.classList.add("done"); setTimeout(stop, 700); return; }
      finishNow();
    },
    fail: function (m) {
      if (finished || failedMsg) return;
      failedMsg = m || "unknown error"; clearInterval(creep); clearInterval(tipT);
      root.classList.add("err");
      status.textContent = "Flight diverted · could not start: " + failedMsg;
      tip.textContent = "Check your connection and try again. Details are in the browser console.";
      if (scene) scene.fail();
    },
  };
  window.splash = demo ? { stage: function () {}, bytes: function () {}, done: function () {}, fail: function () {} } : api;
  $("sp-retry").onclick = function () { location.reload(); };
  addEventListener("unhandledrejection", function (e) { if (!demo) api.fail(String(e.reason && e.reason.message || e.reason)); });
  addEventListener("error", function (e) { if (e.message && !demo) api.fail(e.message); });
  text(); set(0.02);

  // ?splash=demo: a simulated load, for designing themes without waiting for the real thing.
  if (demo) {
    window.__splashDemo = true;
    var k = 0, total = 35.7 * 1048576;
    var sim = setInterval(function () {
      k++;
      if (k === 3) api.stage(1);
      if (k === 6) api.stage(2);
      if (k > 6 && k <= 40) api.bytes(total * (k - 6) / 34, total);
      if (k === 41) { if (params.get("fail")) { api.fail("NetworkError when attempting to fetch resource."); clearInterval(sim); } else api.stage(3); }
      if (k === 45) { api.done(); clearInterval(sim); }
    }, 150);
  }
})();
