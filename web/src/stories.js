// "Stories": scroll through a topic while one chart moves along with the text. Every number in the text is read from the data.
import { fmt, fmtFull, monthLabel } from "./format.js";
import { monthsFrom, monthName, monthDate, pct } from "./facts.js";
import { valueAt, spread, niceStep } from "./race.js";
import { business } from "./profile.js";
import { FONT, clamp } from "./camera3d.js";
import { showTip, hideTip } from "./charts.js";
import { el, copyLink, path, lookLink } from "./pages.js";

const line = (name, series, ks) => ({ name, values: ks.map((k) => series.get(k) ?? null) });
const million = (v) => `${(v / 1e6).toFixed(1)} million`;
const sumOver = (s, a, b) => monthsFrom(a, b).reduce((t, k) => t + (s.get(k) || 0), 0);
const firstMonth = (from, to, test) => monthsFrom(from, to).find(test);

/** A story = { id, title, blurb, scenes: [{ labels, series, format }], steps: [{ scene, at (index), focus, title, text }] }. */
export async function buildStories(ctx) {
  const F = await ctx.facts(), dom = F.nationalAir.Domestic, intl = F.nationalAir.International, last = F.span.airlines.last;
  const scene = (from, to, parts, note) => { const ks = monthsFrom(from, to); return { ks, labels: ks.map((k) => monthLabel(monthDate(k))), full: ks.map(monthName), series: parts.map(([n, s]) => line(n, s, ks)), format: "compact", note }; };
  const step = (sc, k, focus, title, text) => ({ scene: 0, at: sc.ks.indexOf(k), focus, title, text });
  const out = [];
  {
    const sc = scene(201804, last, [["Domestic", dom], ["International", intl]]);
    const back = firstMonth(202101, last, (k) => dom.get(k) >= dom.get(201900 + (k % 100)));
    const low = firstMonth(202101, 202112, (k) => dom.get(k) === Math.min(...monthsFrom(202102, 202112).map((m) => dom.get(m))));
    const peakK = [...dom].filter(([k]) => k > 202200).sort((a, b) => b[1] - a[1])[0][0];
    out.push({ id: "covid", title: "The year the skies went quiet", blurb: "What the pandemic did to flying in India, and how long the recovery took.", scenes: [sc], steps: [
      step(sc, 201912, ["Domestic"], "Before", `In December 2019 Indian airlines carried ${million(dom.get(201912))} passengers inside the country, and ${million(intl.get(201912))} on international flights (foreign airlines are not counted here).`),
      step(sc, 202003, ["Domestic"], "March 2020", `Scheduled domestic flights stopped on 25 March. The month still ended with ${million(dom.get(202003))} passengers, ${pct(Math.abs(dom.get(202003) / dom.get(201903) - 1), 0).replace("+", "")} fewer than a year before.`),
      step(sc, 202004, ["Domestic", "International"], "Zero", `In April 2020 DGCA's tables show ${dom.get(202004) === 0 ? "no domestic passengers at all" : `${fmtFull(dom.get(202004))} domestic passengers`}. A year earlier the same month had ${million(dom.get(201904))}.`),
      step(sc, 202012, ["Domestic"], "A slow return", `Domestic flights restarted on 25 May, with limits on seats and fares. By December 2020 traffic was back to ${million(dom.get(202012))}, ${((100 * dom.get(202012)) / dom.get(201912)).toFixed(0)}% of the year before.`),
      step(sc, low, ["Domestic"], "The second wave", `Then it fell again: ${million(dom.get(low))} passengers in ${monthName(low)}, against ${million(dom.get(202102))} in February.`),
      step(sc, 202204, ["International"], "The world reopens", `Regular international flights stayed suspended until 27 March 2022, two years in all. In April 2022 Indian airlines flew ${million(intl.get(202204))} international passengers.`),
      ...(back ? [step(sc, back, ["Domestic"], "Level again", `${monthName(back)} was the first month to match the same month of 2019: ${million(dom.get(back))} passengers against ${million(dom.get(201900 + (back % 100)))}.`)] : []),
      step(sc, last, ["Domestic", "International"], "Since then", `The busiest month so far is ${monthName(peakK)}, with ${million(dom.get(peakK))} domestic passengers. The latest, ${monthName(last)}, had ${million(dom.get(last))}.`),
    ] });
  }
  {
    const jet = F.airline.get("Jet Airways"), names = ["IndiGo", "Jet Airways", "Air India", "SpiceJet", "GoAir", "Vistara"];
    const sc = scene(201404, 201912, names.map((n) => [n, F.airline.get(n)]), "Jet Airways' file for Apr–Dec 2015 is missing at DGCA, so its line breaks.");
    const peakK = [...jet].sort((a, b) => b[1] - a[1])[0][0];
    const gain = names.filter((n) => n !== "Jet Airways").map((n) => ({ n, d: sumOver(F.airline.get(n), 201907, 201909) / 3 - sumOver(F.airline.get(n), 201807, 201809) / 3 })).sort((a, b) => b.d - a.d);
    const all = (k) => dom.get(k) + intl.get(k);
    out.push({ id: "jet", title: "The end of Jet Airways", blurb: "India's second-largest airline disappeared in a few months. Where did its passengers go?", scenes: [sc], steps: [
      step(sc, 201503, ["Jet Airways"], "A giant", `In March 2015 Jet Airways carried ${million(jet.get(201503))} passengers, domestic and international. Only ${names.filter((n) => F.airline.get(n).get(201503) > jet.get(201503)).join(" and ") || "nobody"} carried more.`),
      step(sc, peakK, ["Jet Airways"], "The peak", `Its best month in these records was ${monthName(peakK)}: ${million(jet.get(peakK))} passengers.`),
      step(sc, 201812, ["Jet Airways", "IndiGo"], "Standing still", `By December 2018 Jet was at ${million(jet.get(201812))}. IndiGo had reached ${million(F.airline.get("IndiGo").get(201812))}, ${(F.airline.get("IndiGo").get(201812) / jet.get(201812)).toFixed(1)} times as many.`),
      step(sc, 201903, ["Jet Airways"], "Out of money", `Unpaid lessors took back aircraft through early 2019. Passengers fell to ${million(jet.get(201903))} in March, ${pct(Math.abs(jet.get(201903) / jet.get(201803) - 1), 0).replace("+", "")} fewer than a year before.`),
      step(sc, 201904, ["Jet Airways"], "17 April 2019", `The last flight left on 17 April. The month closed with ${fmtFull(Math.round(jet.get(201904)))} passengers.`),
      step(sc, 201909, gain.slice(0, 3).map((g) => g.n), "Who filled the gap", `In July to September 2019, ${gain.slice(0, 3).map((g) => `${g.n} carried ${fmt(g.d)} more a month`).join(", ").replace(/, ([^,]*)$/, " and $1")} than a year before.`),
      step(sc, 201912, names.filter((n) => n !== "Jet Airways"), "The market moved on", `By December 2019 all Indian airlines together carried ${million(all(201912))} passengers, ${all(201912) > all(201812) ? "more" : "fewer"} than the ${million(all(201812))} of a year earlier, when Jet was still flying.`),
    ] });
  }
  {
    const six = F.domestic.get("IndiGo"), names = ["IndiGo", "Air India", "Air India Express", "SpiceJet", "Vistara", "Akasa Air"];
    const share = (n, k) => (100 * (F.domestic.get(n)?.get(k) || 0)) / dom.get(k);
    const sc = scene(201404, last, names.map((n) => [n, F.domestic.get(n)]), "Domestic passengers only.");
    const half = firstMonth(201404, last, (k) => share("IndiGo", k) >= 50);
    const rival = (k) => names.filter((n) => n !== "IndiGo").map((n) => ({ n, v: F.domestic.get(n)?.get(k) || 0 })).sort((a, b) => b.v - a.v)[0];
    const rows = (await business(ctx, "IndiGo")).filter((r) => r.aircraft !== null);
    const steps = [
      step(sc, 201404, ["IndiGo"], "Already ahead", `In April 2014 IndiGo flew ${million(six.get(201404))} domestic passengers, ${share("IndiGo", 201404).toFixed(0)}% of the market.`),
      step(sc, 201812, ["IndiGo"], "Pulling away", `By December 2018 it was ${million(six.get(201812))}, a ${share("IndiGo", 201812).toFixed(0)}% share. The next airline in this chart, ${rival(201812).n}, had ${million(rival(201812).v)}.`),
      ...(half ? [step(sc, half, ["IndiGo"], "More than everyone else together", `In ${monthName(half)} IndiGo carried over half of all domestic passengers for the first time in these records: ${share("IndiGo", half).toFixed(1)}%.`)] : []),
      step(sc, 202204, ["IndiGo"], "Through the pandemic", `It shrank with everyone else in 2020 but came back with its share intact: ${share("IndiGo", 202204).toFixed(0)}% in April 2022.`),
      step(sc, last, ["IndiGo", "Air India"], "Today", `In ${monthName(last)} IndiGo flew ${million(six.get(last))} domestic passengers, a ${share("IndiGo", last).toFixed(0)}% share. ${rival(last).n} was next with ${million(rival(last).v)}.`),
    ];
    const scenes = [sc];
    if (rows.length > 2) {
      const a = rows[0], z = rows.at(-1);
      scenes.push({ labels: rows.map((r) => r.fy), full: rows.map((r) => `FY ${r.fy}`), series: [{ name: "Aircraft", values: rows.map((r) => r.aircraft) }], format: "number", note: "IndiGo's fleet on 31 March each year." });
      steps.push({ scene: 1, at: rows.length - 1, focus: ["Aircraft"], title: "The fleet behind it", text: `IndiGo ended FY ${a.fy} with ${a.aircraft} aircraft and FY ${z.fy} with ${z.aircraft}. Each one carried about ${fmt(z.pax_per_aircraft)} passengers in the latest year.` });
    }
    out.push({ id: "indigo", title: "How IndiGo took over", blurb: "From market leader to more than half of every domestic passenger.", scenes, steps });
  }
  return out;
}

/** The moving chart: draws scene `sc` up to fractional index t, with the `focus` lines in colour and the rest faded. */
function storyChart(host) {
  const canvas = el("canvas", { className: "story-canvas" });
  canvas.setAttribute("role", "img");
  host.append(canvas);
  const ctx = canvas.getContext("2d");
  const now = { t: 0, top: 1, alpha: new Map() };
  let frame = 0, sc = null, focus = [], W = 0, H = 0, hover = null;
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const box = () => ({ l: 46, r: W - (W < 520 ? 100 : 128), t: 26, b: H - 40 });
  const X = (i) => { const b = box(); return b.l + (i / Math.max(1, now.t)) * (b.r - b.l); };
  const topAt = (t) => 1.08 * Math.max(...sc.series.flatMap((s) => [...s.values.slice(0, Math.floor(t + 1e-6) + 1), valueAt(s.values, t)]).map((v) => v ?? 0), 1);
  function draw() {
    const dpr = Math.min(2, devicePixelRatio || 1), b = box();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const Y = (v) => b.b - (v / now.top) * (b.b - b.t), tick = niceStep(now.top), soft = css("--text-3"), colors = sc.series.map((_, i) => css(`--series-${i + 1}`));
    ctx.font = `11px ${FONT}`; ctx.fillStyle = soft; ctx.strokeStyle = css("--grid"); ctx.lineWidth = 1; ctx.globalAlpha = 1;
    ctx.textAlign = "right"; ctx.textBaseline = "middle";
    for (let v = 0; v <= now.top; v += tick) { ctx.beginPath(); ctx.moveTo(b.l, Y(v)); ctx.lineTo(b.r, Y(v)); ctx.stroke(); ctx.fillText(fmt(v, sc.format), b.l - 6, Y(v)); }
    ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    const shown = Math.floor(now.t + 1e-6), every = Math.max(1, Math.ceil((shown + 1) / (W < 520 ? 4 : 7)));
    for (let i = 0; i <= shown; i += every) ctx.fillText(sc.labels[i], X(i), b.b + 17);
    if (sc.note) { ctx.textAlign = "left"; ctx.fillText(sc.note, b.l, H - 5, W - b.l); }
    const ends = [];
    ctx.lineJoin = ctx.lineCap = "round";
    sc.series.forEach((s, i) => {
      const a = now.alpha.get(s.name) ?? 1;
      ctx.globalAlpha = a; ctx.strokeStyle = colors[i]; ctx.lineWidth = 1.5 + 1.8 * a; ctx.beginPath();
      let pen = false;
      const go = (u) => { const v = valueAt(s.values, u); if (v === null) { pen = false; return; } pen ? ctx.lineTo(X(u), Y(v)) : ctx.moveTo(X(u), Y(v)); pen = true; };
      for (let u = 0; u < now.t; u += 0.25) go(u);
      go(now.t);
      ctx.stroke();
      const v = valueAt(s.values, now.t);
      if (v !== null) { ctx.fillStyle = colors[i]; ctx.beginPath(); ctx.arc(X(now.t), Y(v), 4, 0, 7); ctx.fill(); ends.push({ s, v, y: Y(v), a, color: colors[i] }); }
    });
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    const ys = spread(ends.map((e) => e.y), 28, b.t, b.b);
    ends.forEach((e, i) => { ctx.globalAlpha = Math.max(0.45, e.a); ctx.fillStyle = e.color; ctx.font = `600 11px ${FONT}`; ctx.fillText(e.s.name, b.r + 10, ys[i] - 6, W - b.r - 12); ctx.fillStyle = css("--text"); ctx.font = `700 12px ${FONT}`; ctx.fillText(fmt(e.v, sc.format), b.r + 10, ys[i] + 7); });
    ctx.globalAlpha = 1;
    if (hover !== null && hover <= now.t + 0.01) { ctx.strokeStyle = soft; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(X(hover), b.t); ctx.lineTo(X(hover), b.b); ctx.stroke(); }
  }
  const size = () => {
    W = host.clientWidth; H = host.clientHeight;
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = W * dpr; canvas.height = H * dpr; canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    if (sc) draw();
  };
  canvas.onpointermove = canvas.onpointerdown = (e) => {
    if (!sc) return;
    const b = box(), x = e.clientX - canvas.getBoundingClientRect().left;
    const i = Math.round(((x - b.l) / (b.r - b.l)) * now.t);
    if (i < 0 || i > now.t + 0.01) { hover = null; hideTip(); draw(); return; }
    hover = i; draw();
    const list = sc.series.map((s, j) => ({ name: s.name, v: s.values[i], j })).filter((r) => r.v !== null).sort((p, q) => q.v - p.v);
    showTip(el("div", {}, el("div", { className: "th", textContent: sc.full[i] }), ...list.map((r) => { const k = el("i", { className: "k" }); k.style.background = css(`--series-${r.j + 1}`); return el("div", { className: "tr" }, el("span", { className: "tl" }, k, r.name), el("b", { textContent: fmtFull(r.v) })); })), e.clientX, e.clientY);
  };
  canvas.onpointerleave = () => { hover = null; hideTip(); if (sc) draw(); };
  return {
    canvas, size,
    stop: () => cancelAnimationFrame(frame),
    to(next, t, names, label) {
      cancelAnimationFrame(frame);
      const jump = next !== sc || matchMedia("(prefers-reduced-motion: reduce)").matches;
      const fresh = next !== sc;
      sc = next; focus = names; hover = null; hideTip();
      canvas.setAttribute("aria-label", label);
      const want = new Map(sc.series.map((s) => [s.name, focus.includes(s.name) ? 1 : 0.28]));
      if (fresh) now.alpha = new Map(want);
      const from = { t: now.t, top: now.top, alpha: new Map(now.alpha) }, goal = { t, top: topAt(t) };
      const t0 = performance.now(), ms = jump ? 0 : clamp(Math.abs(t - now.t) * 45, 500, 1800);
      const tick = (at) => {
        const u = ms ? clamp((at - t0) / ms, 0, 1) : 1, k = u * u * (3 - 2 * u);
        now.t = from.t + (goal.t - from.t) * k;
        now.top = u < 1 ? Math.max(topAt(now.t), from.top + (goal.top - from.top) * k) : goal.top;
        for (const [n, v] of want) now.alpha.set(n, (from.alpha.get(n) ?? v) + (v - (from.alpha.get(n) ?? v)) * k);
        draw();
        if (u < 1 && canvas.isConnected) frame = requestAnimationFrame(tick);
      };
      tick(t0);
    },
    inspect: () => ({ t: now.t, focus }),
  };
}

export async function storiesPage(ctx, host, [id]) {
  const stories = await buildStories(ctx), story = stories.find((s) => s.id === id);
  if (!story) {
    host.append(el("div", { className: "page-head" }, el("div", {}, el("h2", { textContent: "Stories" }), el("p", { className: "hint", textContent: "Scroll, and the chart moves with the text. All figures come from the same DGCA data as the dashboards." }))),
      el("div", { className: "story-list" }, ...stories.map((s) => el("a", { className: "card story-card", href: path("stories", s.id) }, el("h3", { textContent: s.title }), el("p", { textContent: s.blurb })))));
    return "Stories";
  }
  const stage = el("div", { className: "story-stage" }), text = el("div", { className: "story-text" });
  const steps = story.steps.map((s, i) => { const b = el("section", { className: "story-step" }, el("div", { className: "story-box" }, el("h3", { textContent: s.title }), el("p", { textContent: s.text }))); b.dataset.step = i; return b; });
  text.append(...steps);
  const next = stories[(stories.indexOf(story) + 1) % stories.length];
  host.append(el("div", { className: "page-head" }, el("div", {}, el("p", { className: "eyebrow" }, el("a", { href: path("stories"), textContent: "Stories" })), el("h2", { textContent: story.title }), el("p", { className: "hint", textContent: story.blurb })), el("div", { className: "frow" }, copyLink())),
    el("div", { className: "story" }, stage, text),
    el("p", { className: "story-next" }, "Next: ", el("a", { href: path("stories", next.id), textContent: next.title }), id === "covid" ? null : el("span", {}, ". Or look up ", lookLink("airline", id === "jet" ? "Jet Airways" : "IndiGo"), ".")));
  const chart = storyChart(stage);
  let active = -1;
  const show = (i) => {
    if (i === active) return;
    active = i;
    steps.forEach((s, j) => s.classList.toggle("on", j === i));
    const s = story.steps[i];
    chart.to(story.scenes[s.scene], s.at, s.focus, `${s.title}. ${s.text}`);
  };
  ctx.later(() => {
    chart.size();
    show(0);
    const seen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) show(Number(e.target.dataset.step)); }, { rootMargin: "-50% 0px -49% 0px" });
    steps.forEach((s) => seen.observe(s));
    const ro = new ResizeObserver(() => chart.size());
    ro.observe(stage);
    ctx.cleanup(() => { seen.disconnect(); ro.disconnect(); chart.stop(); });
  });
  chart.canvas.inspect = chart.inspect;                                  // test hook
  return story.title;
}
