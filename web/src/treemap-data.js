// Treemap maths (no DOM, so it can be tested under node): rows -> tiles and a squarified layout.
// One dimension (one tile each) and at least one measure (the first sets the tile area).
export const canTreemap = (spec) => (spec.dimensions || []).length === 1 && (spec.measures || []).length >= 1;

/** Rows -> tiles sorted largest first. Tiles with no value or a value of zero or less have no area, so they are counted in `dropped` instead. */
export function treemapTiles(spec, rows) {
  const dn = spec.dimensions[0], sm = spec.measures[0];
  const have = rows.filter((r) => Number.isFinite(r[sm]) && r[sm] > 0);
  const total = have.reduce((s, r) => s + r[sm], 0);
  const tiles = have.map((r) => ({ name: String(r[dn]), value: r[sm], share: r[sm] / total, row: r })).sort((a, b) => b.value - a.value);
  return { tiles, total, dropped: rows.length - have.length };
}

/** Squarified layout (Bruls, Huizing, van Wijk): tiles (largest first) -> same tiles with x, y, w, h filling the box; area is proportional to value. */
export function squarify(tiles, W, H) {
  const total = tiles.reduce((s, t) => s + t.value, 0);
  const out = [];
  if (!tiles.length || !(total > 0) || !(W > 0) || !(H > 0)) return out;
  const scale = (W * H) / total;
  let x = 0, y = 0, w = W, h = H, i = 0;
  const worst = (areas, side) => {
    const s = areas.reduce((a, b) => a + b, 0), mx = Math.max(...areas), mn = Math.min(...areas);
    return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
  };
  while (i < tiles.length) {
    const side = Math.min(w, h), row = [];
    let areas = [];
    while (i < tiles.length) {
      const a = tiles[i].value * scale;
      if (areas.length && worst([...areas, a], side) > worst(areas, side)) break;
      areas.push(a); row.push(tiles[i]); i++;
    }
    const sum = areas.reduce((a, b) => a + b, 0), thick = sum / side;
    let o = 0;
    row.forEach((t, k) => {
      const len = areas[k] / thick;
      out.push(w >= h ? { ...t, x, y: y + o, w: thick, h: len } : { ...t, x: x + o, y, w: len, h: thick });
      o += len;
    });
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
  }
  return out;
}
