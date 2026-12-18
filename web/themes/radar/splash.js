// Radar loading screen: the default route map on a scope, with range rings and a sweeping beam.
// Loaded by web/splash/splash.js because theme.css sets  #splash{--splash-scene:radar}. See splash.js for the scene API.
SplashScenes.register("radar", function (ctx) {
  var beam = ctx.color("route");
  return ctx.routes({
    labels: 7,
    planes: 10,
    decorate: function (g, t, view, state) {
      var cx = view.w / 2, cy = view.h / 2, R = Math.min(view.w, view.h) / 2 - 4, a = (t / 1000) * 1.4;
      g.save();
      g.beginPath(); g.arc(cx, cy, R + 1, 0, 7); g.clip();
      g.strokeStyle = beam; g.lineWidth = 1;
      for (var i = 1; i <= 5; i++) { g.globalAlpha = i === 5 ? 0.35 : 0.14; g.beginPath(); g.arc(cx, cy, (R * i) / 5, 0, 7); g.stroke(); }
      g.globalAlpha = 0.08; g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
      if (!ctx.reduced && !state.failed && g.createConicGradient) {
        var cg = g.createConicGradient(a - 0.9, cx, cy);
        cg.addColorStop(0, "rgba(0,0,0,0)"); cg.addColorStop(0.14, beam); cg.addColorStop(0.1401, "rgba(0,0,0,0)"); cg.addColorStop(1, "rgba(0,0,0,0)");
        g.globalCompositeOperation = "lighter"; g.globalAlpha = 0.22; g.fillStyle = cg;
        g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();
      }
      g.restore();
    },
  });
});
