import { centre, inside, type Pt, type Rect } from '../geometry.ts';
import type { Project } from '../project.ts';
import type { WallPiece } from './walls.ts';
import type { Planted } from './zones.ts';

/** Un client occupe une unité de passage de 0,90 m : on ne circule pas plus près d'un meuble. */
const HALF = 0.45;
const CELL = 0.3;
/** Au-delà, l'espace devant la rangée n'est plus une allée. */
const WIDEST = 5;

/**
 * Allées en cul-de-sac : on barre chaque allée au milieu de la rangée qui la borde. Si l'un
 * des deux côtés ne mène plus à aucune issue, on ne peut en sortir que d'un seul côté.
 * Rend le milieu de ces allées par zone, en unités de page.
 */
export function findDeadEnds(p: Project, all: Map<string, Planted>, walls: WallPiece[]): Map<string, Pt[]> {
  const out = new Map<string, Pt[]>();
  const u = 1 / p.scale, cell = CELL * u, o = p.outline;
  const exits = p.items.filter((i) => i.kind === 'issue' || i.kind === 'entree').map(centre);
  const runs = p.zones.flatMap((z) => {
    const q = all.get(z.id);
    return q ? q.layout.rows.flatMap((r) => r.runs).map((r) => ({ zone: z, box: q.toPage(r) })) : [];
  });
  if (!exits.length || !runs.length) return out;

  const X = Math.min(...o.map((q) => q.x)), Y = Math.min(...o.map((q) => q.y));
  const w = Math.ceil((Math.max(...o.map((q) => q.x)) - X) / cell), h = Math.ceil((Math.max(...o.map((q) => q.y)) - Y) / cell);
  const free = new Uint8Array(w * h);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) free[r * w + c] = inside(o, { x: X + (c + 0.5) * cell, y: Y + (r + 0.5) * cell }) ? 1 : 0;
  const shut = (q: Rect) => {
    const m = HALF * u;
    for (let r = Math.max(0, Math.ceil((q.y0 - m - Y) / cell - 0.5)); r < h && Y + (r + 0.5) * cell < q.y1 + m; r++)
      for (let c = Math.max(0, Math.ceil((q.x0 - m - X) / cell - 0.5)); c < w && X + (c + 0.5) * cell < q.x1 + m; c++) free[r * w + c] = 0;
  };
  for (const i of p.items) if (i.kind === 'fixe' || i.kind === 'mur' || i.kind === 'poteau') shut(i);
  for (const q of [...walls, ...runs.map((r) => r.box)]) shut(q);

  const at = (q: Pt): number => {
    const c = Math.floor((q.x - X) / cell), r = Math.floor((q.y - Y) / cell);
    return c < 0 || r < 0 || c >= w || r >= h ? -1 : r * w + c;
  };
  /** Case libre la plus proche : l'étiquette d'une issue est posée sur le mur. */
  const near = (q: Pt, reach: number): number => {
    let best = -1, d = reach * u;
    const n = Math.ceil(d / cell);
    for (let dr = -n; dr <= n; dr++)
      for (let dc = -n; dc <= n; dc++) {
        const k = at({ x: q.x + dc * cell, y: q.y + dr * cell });
        const e = Math.hypot(dc, dr) * cell;
        if (k >= 0 && free[k] && e < d) [best, d] = [k, e];
      }
    return best;
  };
  const doors = exits.map((e) => near(e, 2.5)).filter((k) => k >= 0);
  const queue = new Int32Array(w * h);
  /** Cases d'où l'on rejoint une issue sans passer par le barrage. */
  const flood = (barred: ReadonlySet<number>): Uint8Array => {
    const seen = new Uint8Array(w * h);
    let n = 0;
    const push = (k: number) => {
      if (!free[k] || seen[k] || barred.has(k)) return;
      seen[k] = 1;
      queue[n++] = k;
    };
    doors.forEach(push);
    for (let i = 0; i < n; i++) {
      const k = queue[i], c = k % w;
      if (c) push(k - 1);
      if (c < w - 1) push(k + 1);
      if (k >= w) push(k - w);
      if (k < w * (h - 1)) push(k + w);
    }
    return seen;
  };

  for (const { zone, box } of runs) {
    const flat = zone.direction === 'horizontal';
    const m = centre(box);
    for (const way of [-1, 1]) {
      const edge = flat ? (way < 0 ? box.y0 : box.y1) : way < 0 ? box.x0 : box.x1;
      const cells: number[] = [];
      let open = false, hit = false;
      for (let d = HALF * u; d < WIDEST * u; d += cell / 2) {
        const k = at(flat ? { x: m.x, y: edge + way * d } : { x: edge + way * d, y: m.y });
        if (k >= 0 && free[k]) {
          open = true;
          cells.push(k);
        } else if (open || d > 1.2 * u) {
          hit = true;
          break;
        }
      }
      // Un espace plus large n'est pas une allée : on peut toujours y faire demi-tour et le contourner.
      if (!cells.length || !hit) continue;
      const step = flat ? 1 : w;
      const seen = flood(new Set(cells));
      const mid = cells[cells.length >> 1];
      if ([mid - step, mid + step].every((k) => k < 0 || k >= seen.length || seen[k])) continue;
      const spot = { x: X + ((mid % w) + 0.5) * cell, y: Y + (Math.floor(mid / w) + 0.5) * cell };
      const list = out.get(zone.id) ?? [];
      // Les deux rangées qui bordent une allée la trouvent chacune de leur côté.
      if (![...out.values()].flat().some((q) => Math.hypot(q.x - spot.x, q.y - spot.y) < 2 * u)) out.set(zone.id, [...list, spot]);
    }
  }
  return out;
}
