// Quadrant chart maths (no DOM, so it can be tested under node): median, percentile rank, and rows -> dots.
export const canQuadrant = (spec) => (spec.dimensions || []).length >= 1 && (spec.dimensions || []).length <= 2 && (spec.measures || []).length >= 2;

export function median(vals) {
  const v = vals.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Percentile rank 0..100 of each value (ties share their average rank), so the median sits at 50. */
export function percentRank(vals) {
  const ok = vals.filter(Number.isFinite).sort((a, b) => a - b);
  const n = ok.length;
  return vals.map((v) => {
    if (!Number.isFinite(v)) return null;
    if (n < 2) return 50;
    const lo = ok.findIndex((x) => x >= v), hi = ok.length - 1 - [...ok].reverse().findIndex((x) => x <= v);
    return (100 * (lo + hi)) / 2 / (n - 1);
  });
}

/** Rows -> { dots, mx, my, counts }. Dots lacking either measure are left out (reported in `dropped`); zones are named by (x high?, y high?). */
export function quadrantDots(spec, rows, { rank = false } = {}) {
  const [dn, cn] = spec.dimensions, [xm, ym, sm] = spec.measures;
  const have = rows.filter((r) => Number.isFinite(r[xm]) && Number.isFinite(r[ym]));
  const xs = rank ? percentRank(have.map((r) => r[xm])) : have.map((r) => r[xm]);
  const ys = rank ? percentRank(have.map((r) => r[ym])) : have.map((r) => r[ym]);
  const dots = have.map((r, i) => ({ name: String(r[dn]), group: cn ? String(r[cn]) : null, x: xs[i], y: ys[i], size: sm ? r[sm] : null, row: r }));
  const mx = rank ? 50 : median(xs), my = rank ? 50 : median(ys);
  const counts = { tr: 0, tl: 0, br: 0, bl: 0 };
  for (const d of dots) counts[(d.y > my ? "t" : "b") + (d.x > mx ? "r" : "l")]++;   // a dot exactly on a line counts as low
  return { dots, mx, my, counts, dropped: rows.length - have.length };
}

