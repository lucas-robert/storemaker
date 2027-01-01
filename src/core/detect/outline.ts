import { polygonArea, simplify, type Pt } from '../geometry.ts';
import { Grid } from '../raster.ts';

/** Suit le bord d'une zone pleine, trous ignorés, et le simplifie. */
export function traceOutline(g: Grid, tol: number): Pt[] {
  const big = g.components().sort((a, b) => b.cells.length - a.cells.length)[0];
  if (!big) return [];
  const on = new Set(big.cells);
  const has = (c: number, r: number) => c >= 0 && r >= 0 && c < g.w && r < g.h && on.has(r * g.w + c);
  let start = big.cells[0];
  for (const p of big.cells) if (p < start) start = p;
  const sc = start % g.w, sr = (start / g.w) | 0;
  // On longe les arêtes des cases en gardant l'intérieur à droite.
  let c = sc, r = sr, d = 0;
  const pts: Pt[] = [];
  const step = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const ahead = [[0, 0, 0, -1], [-1, 0, 0, 0], [-1, -1, -1, 0], [0, -1, -1, -1]];
  do {
    pts.push({ x: g.x0 + c * g.cell, y: g.y0 + r * g.cell });
    c += step[d][0];
    r += step[d][1];
    const [rx, ry, lx, ly] = ahead[d];
    if (has(c + lx, r + ly)) d = (d + 3) % 4;
    else if (!has(c + rx, r + ry)) d = (d + 1) % 4;
  } while (c !== sc || r !== sr);
  return simplify(pts, tol);
}

/**
 * Contour de la surface de vente : on remplit depuis le texte qui la nomme, en
 * bouchant les portes. La largeur à boucher n'est pas connue d'avance, donc on
 * garde celle dont la surface colle le mieux à celle que le plan annonce.
 */
export function findOutline(
  barrier: Grid,
  seed: Pt,
  metresPerUnit: number,
  expected: number | null,
): { polygon: Pt[]; m2: number } | null {
  const k2 = metresPerUnit * metresPerUnit;
  let best: { polygon: Pt[]; m2: number; score: number } | null = null;
  // Un trait isolé qui entre dans la surface n'en change pas le contour.
  const smooth = Math.round(1 / metresPerUnit / barrier.cell);
  for (const gap of [0.8, 1.6, 2.4, 3.2, 4.4, 6]) {
    const n = Math.max(1, Math.round(gap / 2 / metresPerUnit / barrier.cell));
    const room = floodNear(barrier.dilate(n), seed, 5 / metresPerUnit);
    if (!room) continue;
    const zone = room.dilate(n + smooth).erode(2 * smooth).dilate(smooth);
    const polygon = traceOutline(zone, 0.35 / metresPerUnit);
    if (polygon.length < 4) continue;
    const m2 = polygonArea(polygon) * k2;
    const page = barrier.w * barrier.h * barrier.cell ** 2 * k2;
    if (m2 > 0.5 * page) continue;
    const score = expected ? Math.abs(Math.log(m2 / expected)) : gap;
    if (!best || score < best.score) best = { polygon, m2, score };
  }
  return best;
}

/** Le texte de départ peut être posé sur un meuble : on part de la case libre la plus proche. */
function floodNear(g: Grid, p: Pt, reach: number): Grid | null {
  for (let r = 0; r <= reach; r += g.cell * 2)
    for (let k = 0; k < 16; k++) {
      const x = p.x + r * Math.cos((k * Math.PI) / 8), y = p.y + r * Math.sin((k * Math.PI) / 8);
      if (g.at(x, y)) continue;
      const room = g.flood(x, y);
      // Une case enfermée entre deux traits n'est pas une pièce.
      if (room.count() > 2000) return room;
    }
  return null;
}
