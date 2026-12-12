// "Quiz": three questions a day, the same for everyone, made from the data.
import { fmt } from "./format.js";
import { monthlyRows, yearlyAverage, ranking, seeded, pickSome } from "./facts.js";
import { el, section, chartCard, copyText, lookLink, path } from "./pages.js";
import { niceStep } from "./race.js";

const KEY = "dgca.quiz.v1", FIRST_TRY = 100, SECOND_TRY = 50;
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const save = (o) => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* storage blocked: the score is just not kept */ } };

/** Days in a row up to `day`, counting back from it (or from the day before when today is not played yet). */
export function streak(done, day) {
  const back = (d) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() - 1); return today(x); };
  let d = done[day] === undefined ? back(day) : day, n = 0;
  while (done[d] !== undefined) { n++; d = back(d); }
  return n;
}

/** 100 for a perfect line, less the further the drawn points are from the real ones (as a share of the tallest value shown). */
export function drawScore(drawn, actual, top) {
  const off = actual.reduce((t, v, i) => t + Math.abs(v - drawn[i]), 0) / actual.length / top;
  return Math.max(0, Math.round(100 * (1 - 2.5 * off)));
}

/** The day's three questions. `seed` decides everything. */
export function makeQuiz(F, seed) {
  const random = seeded(`dgca ${seed}`), last = F.span.routes.last, pub = F.published.routes;
  const long = (map, n, months) => ranking(map, last, pub).slice(0, n).map((r) => r.name).filter((name) => map.get(name).size >= months);
  const routes = long(F.routes, 60, 60), cities = long(F.cities, 45, 100);
  const airlines = [...F.airline].filter(([, s]) => [...s.values()].filter((v) => v > 0).length >= 30).map(([n]) => n);
  const choices = (answer, pool) => pickSome([answer, ...pickSome(pool.filter((p) => p !== answer), 3, random)], 4, random);
  const [airline] = pickSome(airlines, 1, random), [route] = pickSome(routes, 1, random), [city] = pickSome(cities, 1, random);
  const years = yearlyAverage(F.cities.get(city), pub, 201504, last).filter((y) => y.months >= 10);
  const known = years.findIndex((y) => y.fy === "2019-20") + 1 || Math.ceil(years.length / 2);
  return [
    { type: "name", kind: "airline", answer: airline, options: choices(airline, airlines), ask: "Which airline is this?" },
    { type: "name", kind: "route", answer: route, options: choices(route, routes), ask: "Which route is this?" },
    { type: "draw", kind: "city", answer: city, years, known, ask: `${city}: what happened next?` },
  ];
}

function nameRound(ctx, F, q, done) {
  const air = q.kind === "airline", series = (air ? F.airline : F.routes).get(q.answer), measure = air ? "pax" : "route_pax";
  const chart = chartCard(ctx, q.ask, air ? "All its passengers by month, domestic and international" : "Passengers by month, both directions", { fact: air ? "airline_monthly" : "route_monthly", dimensions: ["period"], measures: [measure], viz: "line" },
    monthlyRows(series, air ? F.published.airlines : F.published.routes, measure, { absent: air ? null : 0 }));
  chart.classList.add("w-12");
  const say = el("p", { className: "quiz-say", role: "status" });
  let tries = 0;
  const buttons = q.options.map((o) => {
    const b = el("button", { textContent: o });
    b.onclick = () => {
      tries++;
      if (o === q.answer || tries === 2) {
        const score = o === q.answer ? (tries === 1 ? FIRST_TRY : SECOND_TRY) : 0;
        buttons.forEach((x) => { x.disabled = true; if (x.textContent === q.answer) x.classList.add("right"); });
        if (o !== q.answer) b.classList.add("wrong");
        say.replaceChildren(score ? `Yes, ${score} points. ` : "It was ", lookLink(q.kind, q.answer, score ? `See ${q.answer}` : q.answer), ".");
        done(score);
      } else { b.disabled = true; b.classList.add("wrong"); say.textContent = "Not that one. One more try, for half the points."; }
    };
    return b;
  });
  return el("div", { className: "grid" }, chart, el("div", { className: "quiz-options" }, ...buttons), say);
}

const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text !== undefined) e.textContent = text; return e; };

function drawRound(ctx, q, done) {
  const { years, known } = q, n = years.length, real = years.map((y) => y.value), top = Math.max(...real) * 1.25;
  const guess = real.map((v, i) => (i < known ? v : null));
  const box = el("div", { className: "quiz-draw" }), say = el("p", { className: "quiz-say", role: "status", textContent: `Drag across the empty part to draw ${years[known].fy} to ${years[n - 1].fy}. Keyboard: Tab to a year, then the arrow keys.` });
  const check = el("button", { className: "primary", textContent: "Check", disabled: true });
  let shown = false, W, H, X, Y;
  const set = (i, v) => { guess[i] = Math.max(0, Math.min(top, v)); check.disabled = guess.some((g) => g === null); paint(); };
  const points = (list, from, to) => list.slice(from, to).map((v, i) => (v === null ? null : `${X(i + from)},${Y(v)}`)).filter(Boolean).join(" ");
  function paint(focus) {
    W = Math.max(260, box.clientWidth); H = Math.min(380, Math.max(260, W * 0.45));
    const l = 46, r = W - 16, t = 14, b = H - 30;
    X = (i) => l + ((i + 0.5) / n) * (r - l); Y = (v) => b - (v / top) * (b - t);
    const root = svg("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: "draw" });
    for (let v = 0, s = niceStep(top); v <= top; v += s) root.append(svg("line", { x1: l, x2: r, y1: Y(v), y2: Y(v), class: "g" }), svg("text", { x: l - 6, y: Y(v) + 4, "text-anchor": "end" }, fmt(v)));
    const skip = Math.ceil((n * 48) / (r - l));
    years.forEach((y, i) => i % skip === 0 && root.append(svg("text", { x: X(i), y: H - 10, "text-anchor": "middle" }, y.fy.slice(2))));
    const edge = (X(known - 1) + X(known)) / 2;
    root.append(svg("rect", { x: edge, y: t, width: r - edge, height: b - t, class: "blank" }));
    root.append(svg("polyline", { points: points(real, 0, known), class: "real" }));
    const mine = [...Array(known - 1).fill(null), ...guess.slice(known - 1)];
    root.append(svg("polyline", { points: points(mine, 0, n), class: "mine" }));
    if (shown) root.append(svg("polyline", { points: points(real, known - 1, n), class: "real" }));
    for (let i = known; i < n; i++) {
      const v = guess[i], dot = svg("circle", { cx: X(i), cy: Y(v ?? guess[known - 1]), r: 7, class: v === null ? "todo" : "dot", tabindex: shown ? -1 : 0, role: "slider", "aria-label": `Your guess for ${years[i].fy}`, "aria-valuemin": 0, "aria-valuemax": Math.round(top), "aria-valuenow": Math.round(v ?? guess[known - 1]), "aria-valuetext": v === null ? "not drawn yet" : fmt(v) });
      dot.dataset.year = i;
      dot.onkeydown = (e) => { const d = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (!d || shown) return; e.preventDefault(); guess[i] = Math.max(0, Math.min(top, (guess[i] ?? guess[known - 1]) + (d * top) / 40)); check.disabled = guess.some((g) => g === null); paint(i); };
      root.append(dot);
      if (shown) root.append(svg("circle", { cx: X(i), cy: Y(real[i]), r: 4, class: "real-dot" }));
    }
    box.replaceChildren(root);
    if (focus !== undefined) root.querySelector(`[data-year="${focus}"]`).focus();
  }
  let was = null;
  const move = (e) => {
    if (shown) return;
    const r = box.getBoundingClientRect(), x = e.clientX - r.left, v = ((H - 30 - (e.clientY - r.top)) / (H - 44)) * top;
    let i = 0; years.forEach((_, j) => { if (Math.abs(X(j) - x) < Math.abs(X(i) - x)) i = j; });
    if (i < known) return;
    if (was !== null && Math.abs(i - was.i) > 1) for (let j = Math.min(i, was.i) + 1; j < Math.max(i, was.i); j++) guess[j] = was.v + ((v - was.v) * (j - was.i)) / (i - was.i);   // a fast drag skips years
    was = { i, v };
    set(i, v);
  };
  box.onpointerdown = (e) => { if (shown) return; was = null; box.setPointerCapture(e.pointerId); box.onpointermove = move; move(e); };
  box.onpointerup = box.onpointercancel = () => (box.onpointermove = null);
  check.onclick = () => {
    shown = true; check.hidden = true;
    const score = drawScore(guess.slice(known), real.slice(known), Math.max(...real));
    paint();
    say.replaceChildren(`${score} points. The solid line is what really happened. `, lookLink("city", q.answer, `See ${q.answer}`), ".");
    done(score);
  };
  ctx.later(() => { paint(); const ro = new ResizeObserver(() => box.clientWidth !== W && paint()); ro.observe(box); ctx.cleanup(() => ro.disconnect()); });
  const card = section(q.ask, "Domestic passengers in an average month of each fiscal year, arriving plus departing", box, el("div", { className: "frow" }, check));
  card.classList.add("w-12");
  return el("div", { className: "grid" }, card, say);
}

const square = (s) => (s >= 80 ? "🟩" : s >= 40 ? "🟨" : "🟥");

export async function quizPage(ctx, host, [arg]) {
  const F = await ctx.facts(), day = today(), practice = arg === "practice";
  const seed = practice ? `practice ${Math.random()}` : day, quiz = makeQuiz(F, seed);
  const kept = load(), scores = [];
  const head = el("div", { className: "page-head" }, el("div", {}, el("h2", { textContent: practice ? "Practice round" : "Quiz of the day" }), el("p", { className: "hint", textContent: practice ? "Random questions. These do not count towards your streak." : "Three questions, the same for everyone today. New ones tomorrow." })));
  const stage = el("div", { className: "quiz" });
  host.append(head, stage);
  const finish = (list, fresh) => {
    const total = list.reduce((a, b) => a + b, 0);
    if (fresh && !practice) { kept[day] = list; save(kept); }
    const n = streak(kept, day), share = el("button", { className: "primary", textContent: "Copy result" });
    share.onclick = () => copyText(`India aviation quiz ${day}: ${total}/300 ${list.map(square).join("")}\n${location.href.split("#")[0]}#/quiz`, share);
    const again = el("button", { textContent: practice ? "Another round" : "Practice round" });
    again.onclick = () => (practice ? ctx.reload() : ctx.go(path("quiz", "practice")));
    stage.append(el("div", { className: "card quiz-end" }, el("div", { className: "quiz-total", textContent: `${total} / 300` }), el("p", { textContent: list.map(square).join(" ") }),
      practice ? null : el("p", { className: "hint", textContent: n > 1 ? `${n} days in a row.` : "Come back tomorrow to start a streak." }), el("div", { className: "frow" }, practice ? null : share, again)));
  };
  if (!practice && kept[day]) { stage.append(el("p", { textContent: "You have played today." })); finish(kept[day], false); return "Quiz"; }
  const play = (i) => {
    const q = quiz[i];
    const done = (score) => {
      scores.push(score);
      if (i === quiz.length - 1) { finish(scores, true); return; }
      const b = el("button", { className: "primary quiz-next", textContent: "Next question" });
      b.onclick = () => play(i + 1);
      stage.append(b);
      b.focus({ preventScroll: true });
    };
    stage.replaceChildren(el("p", { className: "eyebrow", textContent: `Question ${i + 1} of ${quiz.length}` }), q.type === "name" ? nameRound(ctx, F, q, done) : drawRound(ctx, q, done));
    if (stage.isConnected) ctx.flush();                                  // the first question is drawn once the page is shown
  };
  play(0);
  host.quiz = quiz;                                                      // test hook
  return "Quiz";
}
