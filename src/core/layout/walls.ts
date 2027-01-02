import { exitWidth } from '../detect/exits.ts';
import { dist, inside, nearestOnPolygon, type Pt, type Rect } from '../geometry.ts';
import { isValidated, type Project } from '../project.ts';
import type { Scene } from '../scene.ts';
import { visibleTexts } from '../visible.ts';
import { meet, rectToSegment, RULES } from './layout.ts';

/** Ce qui doit rester dégagé au pied d'un mur : une porte ou un RIA écrits sur le plan. */
export interface Keep extends Pt {
  label: 'porte' | 'ria';
}

/** Gondoles murales : réponse de l'utilisateur, points à dégager et éléments retirés à la main. */
export interface Walls {
  on: boolean;
  keep: Keep[];
  /** Centres des éléments retirés, en unités de page. */
  skip: Pt[];
}

export interface WallPiece extends Rect {
  /** Pan de mur sans interruption auquel appartient l'élément. */
  run: number;
  cut: boolean;
  narrow: boolean;
}

/** Portes et RIA lus dans les textes visibles du plan. Une porte condamnée ne gêne plus. */
export function findKeeps(s: Scene): Keep[] {
  return visibleTexts(s).flatMap((t): Keep[] => {
    const text = t.str.trim();
    if (text.length > 60) return [];
    const at = { x: t.x + (Math.cos(t.angle) * t.width) / 2, y: t.y + (Math.sin(t.angle) * t.width) / 2 };
    if (/^ria\b/i.test(text)) return [{ ...at, label: 'ria' }];
    if (/\bporte\b(?![\s-]*[ée]tiquette)/i.test(text) && !/combler|reboucher|condamn/i.test(text)) return [{ ...at, label: 'porte' }];
    return [];
  });
}

/** Demi-largeur à dégager de chaque côté, en centimètres. */
const HALF = { porte: 100, ria: 60 } as const;
/** Une étiquette plus loin du contour ne parle pas de ce mur. */
const REACH = 300;

/**
 * Garnit le contour d'éléments simple face, en gardant 2,40 m de pourtour devant eux.
 * Seuls les murs droits, dans le sens de la page, sont garnis. Coordonnées en unités de page.
 */
export function plantWalls(p: Project, walls: Walls | null = p.walls): WallPiece[] {
  if (!walls?.on || !isValidated(p)) return [];
  const cm = p.scale * 100;
  const pt = (q: Pt): Pt => ({ x: q.x * cm, y: q.y * cm });
  const rect = (r: Rect): Rect => ({ x0: r.x0 * cm, y0: r.y0 * cm, x1: r.x1 * cm, y1: r.y1 * cm });
  const square = (c: Pt, half: number): Rect => ({ x0: c.x - half, y0: c.y - half, x1: c.x + half, y1: c.y + half });
  const o = p.outline.map(pt);
  const items = (...kinds: string[]) => p.items.filter((i) => kinds.includes(i.kind));
  const posts = items('poteau').map(rect);
  const fixed = items('fixe', 'mur').map(rect);
  // Un meuble à cheval sur le contour, comme une caisse, a besoin de passage de ce côté.
  const astride = fixed.filter((r) => !inside(o, { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 })).map((r) => ({ x0: r.x0 - 100, y0: r.y0 - 100, x1: r.x1 + 100, y1: r.y1 + 100 }));
  const keep: Rect[] = [
    ...astride,
    ...items('issue').map((i) => square(nearestOnPolygon(o, pt({ x: (i.x0 + i.x1) / 2, y: (i.y0 + i.y1) / 2 })), Math.max(90, exitWidth(i.up ?? 1) * 50 + 30))),
    ...items('entree').map((i) => square(nearestOnPolygon(o, pt({ x: (i.x0 + i.x1) / 2, y: (i.y0 + i.y1) / 2 })), 300)),
    ...walls.keep.flatMap((k) => {
      const at = pt(k), near = nearestOnPolygon(o, at);
      return dist(at, near) < REACH ? [square(near, HALF[k.label])] : [];
    }),
    ...p.zones.filter((z) => z.kind !== 'gondoles').map(rect),
  ];

  interface Edge { flat: boolean; from: number; to: number; line: number; inward: 1 | -1 }
  const edges: Edge[] = [];
  o.forEach((b, i) => {
    const a = o[(i + o.length - 1) % o.length];
    const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
    const flat = dx >= dy;
    if (Math.max(dx, dy) < RULES.element || Math.min(dx, dy) > 0.05 * Math.max(dx, dy)) return;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const off = Math.min(dx, dy) / 2 + 5;
    const inward = inside(o, flat ? { x: mid.x, y: mid.y + off } : { x: mid.x + off, y: mid.y }) ? 1 : -1;
    const [u, v] = flat ? [a.y, b.y] : [a.x, b.x];
    edges.push({
      flat, inward, line: inward > 0 ? Math.max(u, v) : Math.min(u, v),
      from: Math.ceil(flat ? Math.min(a.x, b.x) : Math.min(a.y, b.y)), to: Math.floor(flat ? Math.max(a.x, b.x) : Math.max(a.y, b.y)),
    });
  });
  // Dans un angle, le mur le plus long va jusqu'au bout et l'autre s'arrête devant lui.
  edges.sort((a, b) => b.to - b.from - (a.to - a.from));

  const out: WallPiece[] = [];
  let run = 0;
  for (const e of edges) {
    /** Rectangle posé contre le mur, entre deux distances de celui-ci. */
    const strip = (a: number, b: number, near: number, far: number): Rect => {
      const u = e.line + e.inward * near, v = e.line + e.inward * far;
      const lo = Math.min(u, v), hi = Math.max(u, v);
      return e.flat ? { x0: a, x1: b, y0: lo, y1: hi } : { x0: lo, x1: hi, y0: a, y1: b };
    };
    const earlier = out.map(rect);
    const front = RULES.face + RULES.cross;
    const reach = strip(e.from, e.to, 0, front);
    const body = [...keep, ...fixed, ...earlier].filter((r) => meet(r, reach));
    const ahead = [...fixed, ...earlier].filter((r) => meet(r, reach));
    const sides = o.map((b, i) => [o[(i + o.length - 1) % o.length], b] as const).filter(([a, b]) => rectToSegment(reach, a, b) === 0);
    const free = (t: number) => {
      const own = strip(t, t + 1, 3, RULES.face), way = strip(t, t + 1, RULES.face, front);
      const c = { x: (own.x0 + own.x1) / 2, y: (own.y0 + own.y1) / 2 }, f = { x: (way.x0 + way.x1) / 2, y: (way.y0 + way.y1) / 2 };
      return !body.some((r) => meet(r, own)) && !ahead.some((r) => meet(r, way)) && inside(o, c) && inside(o, f) && !sides.some(([a, b]) => rectToSegment(own, a, b) === 0 || rectToSegment(way, a, b) === 0);
    };
    for (let t = e.from; t < e.to; ) {
      if (!free(t)) {
        t++;
        continue;
      }
      let end = t;
      while (end < e.to && free(end)) end++;
      run++;
      const full = Math.floor((end - t) / RULES.element);
      const filler = full ? RULES.fillers.find((w) => w <= end - t - full * RULES.element) : undefined;
      let x = t;
      for (const w of [...Array<number>(full).fill(RULES.element), ...(filler ? [filler] : [])]) {
        // L'élément garde son alignement côté allée : c'est son fond qui recule devant un poteau.
        let back = 0;
        for (const q of posts) if (meet(q, strip(x, x + w, 0, RULES.face))) back = Math.max(back, e.inward * ((e.inward > 0 ? (e.flat ? q.y1 : q.x1) : e.flat ? q.y0 : q.x0) - e.line));
        if (RULES.face - back >= RULES.minDepth) {
          const r = strip(x, x + w, back, RULES.face);
          const q = { x0: r.x0 / cm, y0: r.y0 / cm, x1: r.x1 / cm, y1: r.y1 / cm };
          if (!walls.skip.some((s) => s.x > q.x0 && s.x < q.x1 && s.y > q.y0 && s.y < q.y1)) out.push({ ...q, run, cut: back > 0, narrow: w < RULES.element });
          else run++;
        }
        x += w;
      }
      t = end;
    }
  }
  return out;
}
