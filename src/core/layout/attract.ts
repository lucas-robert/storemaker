import type { Pt, Rect } from '../geometry.ts';
import { Grid } from '../raster.ts';
import type { Role } from '../roles.ts';
import { eachSegment, type Scene } from '../scene.ts';
import { visibleLines } from '../visible.ts';

/** Bouts des traits de meubles affichés et visibles dans ce rectangle, en x puis y, sans doublons. */
export function furnitureCorners(s: Scene, roles: Role[], shown: boolean[], metresPerUnit: number, r: Rect): Float32Array {
  const cell = 0.1 / metresPerUnit;
  const keep = (i: number) => {
    const role = roles[s.layer[i]];
    if (!shown[s.layer[i]] || (role !== 'gondole' && role !== 'fixe' && role !== 'fond')) return false;
    return s.bbox[4 * i] <= r.x1 && s.bbox[4 * i + 2] >= r.x0 && s.bbox[4 * i + 1] <= r.y1 && s.bbox[4 * i + 3] >= r.y0;
  };
  const grid = visibleLines(s, new Grid(r.x0, r.y0, r.x1, r.y1, cell), keep);
  const seen = new Set<number>();
  const out: number[] = [];
  const add = (x: number, y: number) => {
    if (x < r.x0 || x > r.x1 || y < r.y0 || y > r.y1 || !grid.at(x, y)) return;
    // Deux bouts à moins de 2 cm ne font qu'un.
    const key = Math.round((x - r.x0) * 5 / cell) * 1e6 + Math.round((y - r.y0) * 5 / cell);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(x, y);
  };
  for (let i = 0; i < s.layer.length; i++) {
    if (!keep(i)) continue;
    eachSegment(s, i, (ax, ay, bx, by) => {
      add(ax, ay);
      add(bx, by);
    });
  }
  return Float32Array.from(out);
}

/**
 * Attire un point sur ce qui est à portée : d'abord un angle, sinon le prolongement
 * d'un bord. Rend le point lui-même si rien n'est assez près.
 */
export function attract(p: Pt, rects: Rect[], corners: Float32Array, reach: number): { at: Pt; caught: boolean } {
  let at = p, d = reach;
  const see = (x: number, y: number) => {
    const e = Math.hypot(x - p.x, y - p.y);
    if (e < d) {
      d = e;
      at = { x, y };
    }
  };
  for (const r of rects) {
    see(r.x0, r.y0);
    see(r.x1, r.y0);
    see(r.x0, r.y1);
    see(r.x1, r.y1);
  }
  for (let i = 0; i < corners.length; i += 2) see(corners[i], corners[i + 1]);
  if (at !== p) return { at, caught: true };
  let { x, y } = p, dx = reach, dy = reach;
  for (const r of rects) {
    if (p.x < r.x0 - reach || p.x > r.x1 + reach || p.y < r.y0 - reach || p.y > r.y1 + reach) continue;
    for (const v of [r.x0, r.x1]) if (Math.abs(v - p.x) < dx) [x, dx] = [v, Math.abs(v - p.x)];
    for (const v of [r.y0, r.y1]) if (Math.abs(v - p.y) < dy) [y, dy] = [v, Math.abs(v - p.y)];
  }
  return { at: { x, y }, caught: dx < reach || dy < reach };
}
