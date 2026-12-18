// Cockpit loading screen: the route map as a navigation display, with a compass rose, engine-style gauges and
// an annunciator strip that lights up as the app loads.
// Loaded by web/splash/splash.js because theme.css sets  #splash{--splash-scene:cockpit}. See splash.js for the scene API.
SplashScenes.register("cockpit", function (ctx) {
  var cssVar = function (n, d) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d; };
  var short = function (c) { return c.replace(/ \(.*\)$/, ""); };
  var mil = function (n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : Math.round(n / 1e3) + "K"; };
  // map on the left and a panel on the right on wide screens; map on top and the panel below on narrow ones
  var split = function (w, h, f) { return w >= 820 ? { map: { x: 0, y: 0, w: w * f, h: h }, panel: { x: w * f, y: h * 0.1, w: w * (0.94 - f), h: h * 0.8 } } : { map: { x: 0, y: 0, w: w, h: h * 0.6 }, panel: { x: w * 0.05, y: h * 0.62, w: w * 0.9, h: h * 0.36 } }; };
  var font = cssVar("--panel", "system-ui,sans-serif"), green = ctx.color("route"), amber = ctx.color("plane"), cyan = "#29d3ff", white = "#e8ebf2", red = ctx.color("fail");
  function gauge(g, x, y, r, v, label, read, t) {
    var a0 = Math.PI * 0.75, a1 = Math.PI * 2.25, a = a0 + (a1 - a0) * Math.max(0, Math.min(1, v));
    g.lineWidth = 2; g.strokeStyle = "#2c323d"; g.beginPath(); g.arc(x, y, r, a0, a1); g.stroke();
    g.strokeStyle = green; g.lineWidth = 4; g.beginPath(); g.arc(x, y, r, a0, a); g.stroke();
    g.strokeStyle = red; g.lineWidth = 4; g.beginPath(); g.arc(x, y, r, a1 - 0.25, a1); g.stroke();
    g.lineWidth = 1.5; g.strokeStyle = white;
    for (var k = 0; k <= 10; k++) { var b = a0 + (a1 - a0) * k / 10, i0 = r - (k % 5 ? 5 : 9); g.beginPath(); g.moveTo(x + Math.cos(b) * i0, y + Math.sin(b) * i0); g.lineTo(x + Math.cos(b) * (r - 1), y + Math.sin(b) * (r - 1)); g.stroke(); }
    g.strokeStyle = white; g.lineWidth = 2.5; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * (r - 6), y + Math.sin(a) * (r - 6)); g.stroke();
    g.fillStyle = white; g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill();
    g.textAlign = "center"; g.textBaseline = "middle";
    g.font = "700 " + Math.round(r * 0.36) + "px " + font; g.fillStyle = green; g.fillText(read, x, y + r * 0.5);
    g.font = "600 " + Math.round(r * 0.22) + "px " + font; g.fillStyle = cyan; g.fillText(label, x, y + r * 0.95);
  }
  return ctx.routes({
    labels: 7, planes: 12, font: "600 11px " + font,
    area: function (w, h) { var m = w >= 820 ? w * 0.2 : 0; return { x: m, y: h * 0.06, w: w - 2 * m, h: h * 0.9 }; },
    under: function (g, t, view, st) {
      var cx = view.w / 2, cy = view.area.y + view.area.h * 0.52, R = Math.min(view.area.w, view.area.h) * 0.5, hdg = 30 + 25 * Math.sin(t / 5000);
      g.strokeStyle = white; g.fillStyle = white; g.lineWidth = 1; g.font = "600 11px " + font; g.textAlign = "center"; g.textBaseline = "middle";
      for (var d = 0; d < 360; d += 5) {
        var a = (d - hdg - 90) * Math.PI / 180, l = d % 30 ? (d % 10 ? 5 : 9) : 13;
        g.globalAlpha = 0.5; g.beginPath(); g.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); g.lineTo(cx + Math.cos(a) * (R - l), cy + Math.sin(a) * (R - l)); g.stroke();
        if (d % 30 === 0) { g.globalAlpha = 0.75; g.fillText(String(d / 10), cx + Math.cos(a) * (R - 24), cy + Math.sin(a) * (R - 24)); }
      }
      g.globalAlpha = 0.18; g.setLineDash([3, 6]); g.beginPath(); g.arc(cx, cy, R * 0.55, 0, 7); g.stroke(); g.setLineDash([]);
      // heading box
      g.globalAlpha = 1; g.fillStyle = "#0a0c10"; g.strokeStyle = white; g.fillRect(cx - 26, cy - R - 26, 52, 20); g.strokeRect(cx - 26 + 0.5, cy - R - 26 + 0.5, 52, 20);
      g.fillStyle = green; g.font = "700 13px " + font; g.fillText(String(Math.round(hdg)).padStart(3, "0"), cx, cy - R - 15);
      g.fillStyle = amber; g.beginPath(); g.moveTo(cx, cy - R + 2); g.lineTo(cx - 6, cy - R - 6); g.lineTo(cx + 6, cy - R - 6); g.closePath(); g.fill();
    },
    decorate: function (g, t, view, st) {
      var W = view.w, H = view.h, p = st.progress;
      // annunciator strip
      var lights = [["ENG", p >= 0.08], ["DATA", p >= 0.14], ["DB", p >= 0.9], ["READY", p >= 1]];
      var lw = 58, lx = 18, ly = 16;
      g.font = "700 11px " + font; g.textAlign = "center"; g.textBaseline = "middle";
      if (st.failed) lights = [["MASTER WARN", Math.floor(t / 400) % 2 === 0]];
      lights.forEach(function (l, i) {
        var w = st.failed ? 120 : lw, x = lx + i * (lw + 6);
        g.fillStyle = l[1] ? (st.failed ? red : "rgba(61,220,132,.16)") : "#10131a"; g.fillRect(x, ly, w, 22);
        g.strokeStyle = l[1] ? (st.failed ? red : green) : "#2c323d"; g.lineWidth = 1; g.strokeRect(x + 0.5, ly + 0.5, w, 22);
        g.fillStyle = l[1] ? (st.failed ? "#fff" : green) : "#4a5160"; g.fillText(l[0], x + w / 2, ly + 12);
      });
      // gauges
      var r = W >= 820 ? Math.min(70, H * 0.12) : 30, gy = W >= 820 ? H * 0.55 : 56 + r;
      var gx1 = W >= 820 ? W * 0.1 : r + 20, gx2 = W >= 820 ? W * 0.9 : W - r - 20;
      gauge(g, gx1, gy, r, p, "N1 %", Math.round(p * 100).toString(), t);
      gauge(g, gx2, gy, r, st.shown / st.total, "ROUTES", st.shown + "", t);
    },
  });
});
