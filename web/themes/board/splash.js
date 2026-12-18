// Departure Board loading screen: the route map beside a split-flap board; each route "departs" as it is drawn.
// Loaded by web/splash/splash.js because theme.css sets  #splash{--splash-scene:board}. See splash.js for the scene API.
SplashScenes.register("board", function (ctx) {
  var cssVar = function (n, d) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d; };
  var short = function (c) { return c.replace(/ \(.*\)$/, ""); };
  var mil = function (n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : Math.round(n / 1e3) + "K"; };
  // map on the left and a panel on the right on wide screens; map on top and the panel below on narrow ones
  var split = function (w, h, f) { return w >= 820 ? { map: { x: 0, y: 0, w: w * f, h: h }, panel: { x: w * f, y: h * 0.1, w: w * (0.94 - f), h: h * 0.8 } } : { map: { x: 0, y: 0, w: w, h: h * 0.6 }, panel: { x: w * 0.05, y: h * 0.62, w: w * 0.9, h: h * 0.36 } }; };
  var mono = cssVar("--font", "ui-monospace,monospace"), amber = ctx.color("route"), cyan = ctx.color("plane");
  var FLAP = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.";
  function cells(row, wide) {
    var r = row.r, out = [];
    if (wide) out.push(("IX " + (101 + row.i * 7)).padEnd(7));
    out.push(short(r[0]).toUpperCase().slice(0, 9).padEnd(10), short(r[1]).toUpperCase().slice(0, 9).padEnd(10), mil(r[2]).padStart(5) + " ");
    return out.join("");
  }
  return ctx.routes({
    labels: 7, planes: 10, font: "600 11px " + mono,
    area: function (w, h) { return split(w, h, 0.5).map; },
    decorate: function (g, t, view, st) {
      var P = split(view.w, view.h, 0.5).panel, wide = P.w > 420;
      var cols = (wide ? 7 : 0) + 31 + 9, cw = Math.min(15, P.w / cols), ch = cw * 1.5, gap = cw * 0.12, rowH = ch + 6;
      var x0 = P.x + (P.w - cols * cw) / 2, y = P.y;
      g.textBaseline = "middle"; g.textAlign = "center";
      g.font = "700 " + Math.round(cw * 1.25) + "px " + mono; g.fillStyle = amber; g.textAlign = "left";
      g.fillText("✈ DEPARTURES", x0, y + ch / 2);
      var d = new Date(), hm = String(d.getHours()).padStart(2, "0") + (d.getSeconds() % 2 ? " " : ":") + String(d.getMinutes()).padStart(2, "0");
      g.textAlign = "right"; g.fillText(hm, x0 + cols * cw, y + ch / 2);
      y += rowH * 1.4;
      g.font = "600 " + Math.round(cw * 0.85) + "px " + mono; g.fillStyle = cssVar("--text-3", "#8f8870"); g.textAlign = "left";
      var hc = wide ? [["FLIGHT", 0], ["FROM", 7], ["TO", 17], ["PAX/YR", 27], ["STATUS", 33]] : [["FROM", 0], ["TO", 10], ["PAX/YR", 20], ["STATUS", 26]];
      hc.forEach(function (h) { g.fillText(h[0], x0 + h[1] * cw + cw * 0.2, y); });
      y += rowH * 0.8;
      var fit = Math.max(1, Math.floor((P.y + P.h - y) / rowH)), from = Math.max(0, st.shown - fit);
      g.font = "700 " + Math.round(cw * 1.15) + "px " + mono; g.textAlign = "center";
      for (var i = from; i < st.shown; i++, y += rowH) {
        var at = st.revealedAt[i], drawn = t - at > 750;
        var status = st.failed && !drawn ? "CANCELLED" : drawn ? "DEPARTED " : "BOARDING ";
        var text = cells({ r: st.routes[i], i: i }, wide) + status, sAt = at + (drawn ? 750 : 0);
        for (var j = 0; j < text.length; j++) {
          var x = x0 + j * cw, statusCol = j >= text.length - 9, settle = (statusCol ? sAt : at) + 40 + j * 10 + ((i * 7 + j * 13) % 5) * 25;
          var c = text[j];
          if (t < settle && c !== " ") c = FLAP[Math.floor(t / 45 + j * 3 + i) % FLAP.length];
          g.fillStyle = "#14171c"; g.fillRect(x + gap / 2, y, cw - gap, ch);
          g.fillStyle = statusCol ? (status[0] === "C" ? ctx.color("fail") : status[0] === "D" ? "#6bff8a" : (Math.floor(t / 500) % 2 ? amber : "#7a5500")) : (j < (wide ? 7 : 0) ? cyan : "#f4ecd4");
          g.fillText(c, x + cw / 2, y + ch / 2 + 1);
          g.fillStyle = "rgba(0,0,0,.55)"; g.fillRect(x + gap / 2, y + ch / 2, cw - gap, 1);
        }
      }
    },
  });
});
