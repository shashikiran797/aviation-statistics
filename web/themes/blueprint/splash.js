// Blueprint loading screen: the route network as a technical drawing, on a drafting grid with a title block.
// Loaded by web/splash/splash.js because theme.css sets  #splash{--splash-scene:blueprint}. See splash.js for the scene API.
SplashScenes.register("blueprint", function (ctx) {
  var cssVar = function (n, d) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d; };
  var short = function (c) { return c.replace(/ \(.*\)$/, ""); };
  var mil = function (n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : Math.round(n / 1e3) + "K"; };
  // map on the left and a panel on the right on wide screens; map on top and the panel below on narrow ones
  var split = function (w, h, f) { return w >= 820 ? { map: { x: 0, y: 0, w: w * f, h: h }, panel: { x: w * f, y: h * 0.1, w: w * (0.94 - f), h: h * 0.8 } } : { map: { x: 0, y: 0, w: w, h: h * 0.6 }, panel: { x: w * 0.05, y: h * 0.62, w: w * 0.9, h: h * 0.36 } }; };
  var draft = cssVar("--draft", "ui-monospace,monospace"), line = ctx.color("route"), yellow = ctx.color("city");
  function arrow(g, x, y, ang) { g.save(); g.translate(x, y); g.rotate(ang); g.beginPath(); g.moveTo(0, 0); g.lineTo(-7, -3); g.lineTo(-7, 3); g.closePath(); g.fill(); g.restore(); }
  return ctx.routes({
    labels: 8, planes: 8, font: "600 11px " + draft,
    under: function (g, t, view) {
      var W = view.w, H = view.h;
      g.strokeStyle = line; g.lineWidth = 1;
      for (var x = 0; x < W; x += 16) { g.globalAlpha = x % 80 ? 0.06 : 0.14; g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); g.stroke(); }
      for (var y = 0; y < H; y += 16) { g.globalAlpha = y % 80 ? 0.06 : 0.14; g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); g.stroke(); }
      g.globalAlpha = 0.6; g.strokeRect(12.5, 12.5, W - 25, H - 13); g.globalAlpha = 0.25; g.strokeRect(17.5, 17.5, W - 35, H - 23);
    },
    decorate: function (g, t, view, st) {
      var W = view.w, P = ctx.data.places;
      g.strokeStyle = line; g.fillStyle = line; g.lineWidth = 1; g.font = "600 10px " + draft; g.textBaseline = "middle";
      // construction marks on every city that is drawn
      var seen = {};
      for (var i = 0; i < st.shown; i++) [st.routes[i][0], st.routes[i][1]].forEach(function (c) {
        if (seen[c]) return; seen[c] = 1;
        var q = view.xy(P[c]); g.globalAlpha = 0.55;
        g.beginPath(); g.arc(q[0], q[1], 6, 0, 7); g.moveTo(q[0] - 10, q[1]); g.lineTo(q[0] + 10, q[1]); g.moveTo(q[0], q[1] - 10); g.lineTo(q[0], q[1] + 10); g.stroke();
      });
      // a dimension line on the busiest route
      if (st.shown && t - st.revealedAt[0] > 750) {
        var a = view.xy(P[st.routes[0][0]]), b = view.xy(P[st.routes[0][1]]), ang = Math.atan2(b[1] - a[1], b[0] - a[0]), nx = Math.sin(ang) * 26, ny = -Math.cos(ang) * 26;
        if (ny > 0) { nx = -nx; ny = -ny; }
        g.globalAlpha = 0.9; g.fillStyle = yellow; g.strokeStyle = yellow;
        g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(a[0] + nx * 1.2, a[1] + ny * 1.2); g.moveTo(b[0], b[1]); g.lineTo(b[0] + nx * 1.2, b[1] + ny * 1.2);
        g.moveTo(a[0] + nx, a[1] + ny); g.lineTo(b[0] + nx, b[1] + ny); g.stroke();
        arrow(g, a[0] + nx, a[1] + ny, ang + Math.PI); arrow(g, b[0] + nx, b[1] + ny, ang);
        g.save(); g.translate((a[0] + b[0]) / 2 + nx * 1.5, (a[1] + b[1]) / 2 + ny * 1.5); g.rotate(ang > Math.PI / 2 || ang < -Math.PI / 2 ? ang + Math.PI : ang);
        g.textAlign = "center"; g.fillText(mil(st.routes[0][2]) + " PAX / YR", 0, 0); g.restore();
      }
      // north arrow
      g.globalAlpha = 0.8; g.strokeStyle = line; g.fillStyle = line;
      var nxp = 46, nyp = 60; g.beginPath(); g.arc(nxp, nyp, 16, 0, 7); g.stroke();
      g.beginPath(); g.moveTo(nxp, nyp - 22); g.lineTo(nxp - 6, nyp + 8); g.lineTo(nxp, nyp + 3); g.closePath(); g.fill();
      g.textAlign = "center"; g.fillText("N", nxp, nyp - 30);
      // title block
      if (W >= 560) {
        var rows = [["PROJECT", "INDIA DOMESTIC NETWORK"], ["SHEET", "A-01  ROUTES " + st.shown + "/" + st.total], ["SCALE", "1 : 25 000 000"], ["DRAWN", "IN YOUR BROWSER"], ["STATUS", st.failed ? "REJECTED" : st.progress >= 1 ? "APPROVED" : "DRAFT " + Math.round(st.progress * 100) + "%"]];
        var bw = 250, rh = 18, bx = W - bw - 26, by = 26;
        g.globalAlpha = 0.85; g.strokeStyle = line; g.fillStyle = ctx.color("bg"); g.fillRect(bx, by, bw, rh * rows.length); g.strokeRect(bx + 0.5, by + 0.5, bw, rh * rows.length);
        rows.forEach(function (r, k) {
          var yy = by + k * rh; g.globalAlpha = 0.5; g.beginPath(); g.moveTo(bx, yy + 0.5); g.lineTo(bx + bw, yy + 0.5); g.moveTo(bx + 62.5, yy); g.lineTo(bx + 62.5, yy + rh); g.stroke();
          g.globalAlpha = 0.95; g.textAlign = "left"; g.fillStyle = line; g.fillText(r[0], bx + 6, yy + rh / 2 + 1);
          g.fillStyle = k === 4 ? (st.failed ? ctx.color("fail") : yellow) : line; g.fillText(r[1], bx + 70, yy + rh / 2 + 1);
        });
      }
    },
  });
});
