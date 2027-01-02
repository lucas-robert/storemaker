import { Grid, clipBox, rings } from './raster.ts';
import { eachSegment, NONE, pathCount, type Scene, type SceneText } from './scene.ts';

/**
 * Dessine dans une grille ce qui se voit vraiment : un aplat posé plus tard
 * efface les traits qu'il recouvre, comme à l'impression. Sans cela, d'anciennes
 * versions du plan cachées sous un fond blanc ressortiraient.
 */
export function visibleLines(
  s: Scene,
  grid: Grid,
  /** Vrai pour garder le tracé, ou les bits à poser pour distinguer plusieurs familles. */
  keep: (path: number) => boolean | number,
  minCover = 4,
): Grid {
  const cellMin = grid.cell * minCover;
  for (let i = 0; i < pathCount(s); i++) {
    const stroke = s.stroke[i] !== NONE, fill = s.fill[i] !== NONE;
    if (!stroke && !fill) continue;
    const x0 = s.bbox[4 * i], y0 = s.bbox[4 * i + 1], x1 = s.bbox[4 * i + 2], y1 = s.bbox[4 * i + 3];
    const kept = Number(keep(i));
    const box = clipBox(s, s.clip[i]);
    if (fill && x1 - x0 > cellMin && y1 - y0 > cellMin && (!box || (squareClip(s, s.clip[i]) && box[0] <= x0 + cellMin && box[1] <= y0 + cellMin && box[2] >= x1 - cellMin && box[3] >= y1 - cellMin))) {
      grid.polygon(rings(s, i), 0);
    }
    if (!kept || s.stroke[i] === 0xffffff || (!stroke && s.fill[i] === 0xffffff)) continue;
    eachSegment(s, i, (ax, ay, bx, by) => {
      if (box && (Math.max(ax, bx) < box[0] || Math.min(ax, bx) > box[2] || Math.max(ay, by) < box[1] || Math.min(ay, by) > box[3])) return;
      grid.line(ax, ay, bx, by, kept);
    });
  }
  return grid;
}

/** Textes qu'aucun aplat posé ensuite ne recouvre : les autres viennent d'anciennes versions du plan. */
export function visibleTexts(s: Scene): SceneText[] {
  const cell = Math.max(s.width, s.height) / 60;
  const buckets = new Map<number, { t: SceneText; x: number; y: number; hidden: boolean }[]>();
  const all = s.texts.map((t) => {
    const x = t.x + (Math.cos(t.angle) * t.width) / 2, y = t.y + (Math.sin(t.angle) * t.width) / 2;
    const e = { t, x, y, hidden: false };
    const key = Math.floor(y / cell) * 1000 + Math.floor(x / cell);
    buckets.set(key, [...(buckets.get(key) ?? []), e]);
    return e;
  });
  for (let i = 0; i < pathCount(s); i++) {
    if (s.fill[i] === NONE) continue;
    const [x0, y0, x1, y1] = s.bbox.subarray(4 * i, 4 * i + 4);
    let shape: number[][] | null = null;
    for (let r = Math.floor(y0 / cell); r <= Math.floor(y1 / cell); r++)
      for (let c = Math.floor(x0 / cell); c <= Math.floor(x1 / cell); c++)
        for (const e of buckets.get(r * 1000 + c) ?? []) {
          // Un fond de texte ou un hachurage fin ne cache rien : il faut couvrir le mot entier.
          if (e.hidden || e.t.after > i || e.x < x0 || e.x > x1 || e.y < y0 || e.y > y1 || Math.max(x1 - x0, y1 - y0) < e.t.width) continue;
          const box = clipBox(s, s.clip[i]);
          if (box && (e.x < box[0] || e.x > box[2] || e.y < box[1] || e.y > box[3] || !squareClip(s, s.clip[i]))) continue;
          shape ??= rings(s, i);
          e.hidden = shape.some((p) => covers(p, e.x, e.y));
        }
  }
  return all.filter((e) => !e.hidden).map((e) => e.t);
}

const covers = (p: number[], x: number, y: number): boolean => {
  let r = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
    if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) r = !r;
  return r;
};

/** Vrai si toutes les découpes sont de simples rectangles : sinon l'aplat ne couvre pas ce qu'il semble couvrir. */
export function squareClip(s: Scene, clip: number): boolean {
  for (let k = clip; k !== NONE; k = s.clips[k].parent) {
    const p = s.clips[k].path;
    let area = 0;
    for (const r of rings(s, p))
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) area += r[j] * r[i + 1] - r[i] * r[j + 1];
    const box = (s.bbox[4 * p + 2] - s.bbox[4 * p]) * (s.bbox[4 * p + 3] - s.bbox[4 * p + 1]);
    if (Math.abs(area / 2) < 0.98 * box) return false;
  }
  return true;
}
