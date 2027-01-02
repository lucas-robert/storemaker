import { centre, dist, inside, nearestOnSegment, type Pt, type Rect } from '../geometry.ts';
import type { Project } from '../project.ts';
import { meet, RULES } from './layout.ts';

/**
 * Allée centrale proposée : 12 m de large face à l'entrée, du contour jusqu'au pourtour d'en face.
 * Elle glisse de côté pour éviter les poteaux, tant que l'entrée y débouche, et perd jusqu'à
 * 1 m de large quand les files de poteaux sont trop serrées pour 12 m. Unités de page.
 */
export function proposeAisle(p: Project): Rect | null {
  const entry = p.items.find((i) => i.kind === 'entree' && !i.doubt);
  const o = p.outline;
  if (!entry || o.length < 3) return null;
  const u = 1 / p.scale, e = centre(entry);
  // Le bord du contour où s'ouvre l'entrée, en ignorant les petits décrochements.
  let edge: { a: Pt; b: Pt; d: number } | null = null;
  o.forEach((b, i) => {
    const a = o[(i + o.length - 1) % o.length];
    const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
    if (Math.max(dx, dy) < 2 * u || Math.min(dx, dy) > 0.2 * Math.max(dx, dy)) return;
    const d = dist(nearestOnSegment(a, b, e), e);
    if (!edge || d < edge.d) edge = { a, b, d };
  });
  if (!edge) return null;
  const { a, b } = edge as { a: Pt; b: Pt };
  const flat = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  const at = (along: number, side: number): Pt => (flat ? { x: side, y: along } : { x: along, y: side });
  const from = flat ? e.y : e.x, mid = flat ? e.x : e.y;
  const into = inside(o, at(from + 1.5 * u, mid)) ? 1 : -1;
  let depth = 1.5 * u;
  while (inside(o, at(from + into * (depth + 0.1 * u), mid)) && depth < 500 * u) depth += 0.1 * u;
  const far = from + into * (depth - (RULES.setback / 100) * u);
  if ((far - from) * into < 5 * u) return null;

  const half = (RULES.centralAisle / 200) * u;
  const box = (side: number, half: number): Rect => {
    const p0 = at(Math.min(from, far), side - half), p1 = at(Math.max(from, far), side + half);
    return { x0: p0.x, y0: p0.y, x1: p1.x, y1: p1.y };
  };
  const posts = p.items.filter((i) => i.kind === 'poteau');
  const walls = p.items.filter((i) => i.kind === 'mur' || i.kind === 'fixe');
  let best = box(mid, half), low = Infinity;
  // L'entrée garde au moins 1,50 m de part et d'autre de son milieu.
  for (let cut = 0; cut <= 0.5 * u; cut += 0.025 * u)
    for (let s = 0; s <= half - 1.5 * u; s += 0.05 * u)
      for (const side of s ? [mid - s, mid + s] : [mid]) {
        const r = box(side, half - cut);
        const cost = 100 * posts.filter((q) => meet(q, r)).length + 10 * walls.filter((q) => meet(q, r)).length + (40 * cut + s) / u;
        if (cost < low) [low, best] = [cost, r];
      }
  return best;
}
