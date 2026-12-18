// Gazette loading screen: an engraved map beside a front page that sets itself in type as the routes are drawn.
// Loaded by web/splash/splash.js because theme.css sets  #splash{--splash-scene:gazette}. See splash.js for the scene API.
SplashScenes.register("gazette", function (ctx) {
  var cssVar = function (n, d) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d; };
  var short = function (c) { return c.replace(/ \(.*\)$/, ""); };
  var mil = function (n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : Math.round(n / 1e3) + "K"; };
  // map on the left and a panel on the right on wide screens; map on top and the panel below on narrow ones
  var split = function (w, h, f) { return w >= 820 ? { map: { x: 0, y: 0, w: w * f, h: h }, panel: { x: w * f, y: h * 0.1, w: w * (0.94 - f), h: h * 0.8 } } : { map: { x: 0, y: 0, w: w, h: h * 0.6 }, panel: { x: w * 0.05, y: h * 0.62, w: w * 0.9, h: h * 0.36 } }; };
  var serif = cssVar("--serif", "Georgia,serif"), ink = cssVar("--text", "#1b1713"), red = ctx.color("route"), grey = cssVar("--text-3", "#7a705f");
  var hatch = null;
  function pattern(g) {
    if (hatch) return hatch;
    var c = document.createElement("canvas"); c.width = c.height = 6;
    var p = c.getContext("2d"); p.strokeStyle = "rgba(27,23,19,.22)"; p.lineWidth = 0.8;
    p.beginPath(); p.moveTo(0, 6); p.lineTo(6, 0); p.stroke();
    return (hatch = g.createPattern(c, "repeat"));
  }
  function wrap(g, text, x, y, w, lh) {
    var words = text.split(" "), line = "";
    words.forEach(function (wd) { var tst = line ? line + " " + wd : wd; if (g.measureText(tst).width > w && line) { g.fillText(line, x, y); y += lh; line = wd; } else line = tst; });
    if (line) g.fillText(line, x, y);
    return y + lh;
  }
  return ctx.routes({
    labels: 8, planes: 6, font: "italic 600 12px " + serif,
    area: function (w, h) { return split(w, h, 0.52).map; },
    land: function (g, t, view) { g.globalAlpha = Math.min(1, t / 900); g.fillStyle = pattern(g); g.fill(); },
    decorate: function (g, t, view, st) {
      var P = split(view.w, view.h, 0.52).panel, x = P.x, w = Math.min(P.w, 460), y = P.y, big = view.w >= 820;
      g.textBaseline = "alphabetic"; g.textAlign = "left"; g.fillStyle = ink; g.strokeStyle = ink;
      g.lineWidth = 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y); g.stroke();
      g.lineWidth = 0.7; g.beginPath(); g.moveTo(x, y + 4); g.lineTo(x + w, y + 4); g.stroke();
      y += 22;
      g.font = "700 11px " + serif; g.fillStyle = red; g.fillText("STOP PRESS · " + (ctx.data.period || "").toUpperCase(), x, y);
      if (!st.shown) return;
      var top = st.routes[0], k = Math.min(1, (t - st.revealedAt[0]) / 600);
      y += big ? 40 : 28;
      g.globalAlpha = k; g.fillStyle = ink; g.font = "700 " + (big ? 34 : 22) + "px " + serif;
      y = wrap(g, short(top[0]) + "–" + short(top[1]) + " rules India's skies", x, y, w, big ? 38 : 26);
      g.font = "italic " + (big ? 16 : 13) + "px " + serif; g.fillStyle = cssVar("--text-2", "#4a4339");
      y = wrap(g, (top[2] / 1e6).toFixed(1) + " million passengers in a year; the " + st.total + " busiest routes, set below as they come in.", x, y + 4, w, big ? 21 : 17);
      g.globalAlpha = 1; g.strokeStyle = grey; g.lineWidth = 0.7; g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y); g.stroke();
      y += 20;
      var lh = big ? 21 : 17, fit = Math.max(0, Math.floor((P.y + P.h - y) / lh)), from = Math.max(0, st.shown - fit);
      g.font = (big ? 14 : 12) + "px " + serif;
      for (var i = from; i < st.shown; i++, y += lh) {
        var r = st.routes[i], name = (i + 1) + ". " + short(r[0]) + " – " + short(r[1]), n = (r[2] / 1e6).toFixed(2) + "m";
        var chars = Math.floor((t - st.revealedAt[i]) / 14), shown = name.slice(0, chars);
        g.fillStyle = ink; g.textAlign = "left"; g.fillText(shown, x, y);
        if (chars > name.length) {
          var dots = x + g.measureText(name).width + 6, end = x + w - g.measureText(n).width - 6;
          g.fillStyle = grey; for (var d = dots; d < end; d += 5) g.fillRect(d, y - 3, 1.2, 1.2);
          g.fillStyle = ink; g.textAlign = "right"; g.fillText(n, x + w, y);
        }
      }
      if (st.failed) {
        g.save(); g.translate(P.x + w / 2, P.y + P.h * 0.45); g.rotate(-0.18);
        g.strokeStyle = g.fillStyle = ctx.color("fail"); g.lineWidth = 3; g.globalAlpha = 0.85;
        g.font = "700 26px " + serif; g.textAlign = "center"; g.textBaseline = "middle";
        var tw = g.measureText("EDITION DELAYED").width + 30; g.strokeRect(-tw / 2, -24, tw, 48); g.fillText("EDITION DELAYED", 0, 1);
        g.restore();
      }
    },
  });
});
