// Liquid Glass loading screen: the default route map, with a frosted pane floating over it that reports the load.
// Loaded by web/splash/splash.js because theme.css sets  #splash{--splash-scene:liquid-glass}. See splash.js for the scene API.
SplashScenes.register("liquid-glass", function (ctx) {
  var css = function (n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); };
  var pane = function (g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  return ctx.routes({
    labels: 8, planes: 8,
    decorate: function (g, t, view, st) {
      if (view.w < 560) return;
      var w = 230, h = 92, x = view.w - w - 24, y = 24;
      g.save();
      g.globalAlpha = 1; g.fillStyle = css("--glass"); g.strokeStyle = css("--glass-rim"); g.lineWidth = 1;
      g.shadowColor = "rgba(20,30,80,.22)"; g.shadowBlur = 28; g.shadowOffsetY = 10;
      pane(g, x, y, w, h, 22); g.fill();
      g.shadowColor = "transparent"; g.stroke();
      g.textAlign = "left"; g.textBaseline = "alphabetic";
      g.fillStyle = css("--text-2"); g.font = "600 12px system-ui,sans-serif"; g.fillText(st.failed ? "Load failed" : "Routes drawn", x + 20, y + 28);
      g.fillStyle = css("--text"); g.font = "700 26px system-ui,sans-serif"; g.fillText(st.shown + " / " + st.total, x + 20, y + 58);
      g.fillStyle = css("--line"); pane(g, x + 20, y + 70, w - 40, 6, 3); g.fill();
      g.fillStyle = st.failed ? ctx.color("fail") : css("--accent");
      pane(g, x + 20, y + 70, Math.max(6, (w - 40) * Math.min(1, st.progress)), 6, 3); g.fill();
      g.restore();
    },
  });
});
