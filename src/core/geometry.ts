export interface Pt {
  x: number;
  y: number;
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const centre = (r: Rect): Pt => ({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 });
/** Coordonnées d'un point dans un repère tourné de a. */
export const turn = (p: Pt, a: number): Pt => ({ x: p.x * Math.cos(a) + p.y * Math.sin(a), y: -p.x * Math.sin(a) + p.y * Math.cos(a) });
export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

export function polygonArea(p: Pt[]): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j].x * p[i].y - p[i].x * p[j].y;
  return Math.abs(a / 2);
}

export function inside(p: Pt[], q: Pt): boolean {
  let r = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if (p[i].y > q.y !== p[j].y > q.y && q.x < ((p[j].x - p[i].x) * (q.y - p[i].y)) / (p[j].y - p[i].y) + p[i].x) r = !r;
  }
  return r;
}

/** Point du segment ab le plus proche de q. */
export function nearestOnSegment(a: Pt, b: Pt, q: Pt): Pt {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l)) : 0;
  return { x: a.x + t * dx, y: a.y + t * dy };
}

export function nearestOnPolygon(p: Pt[], q: Pt): Pt {
  let best = p[0], d = Infinity;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const n = nearestOnSegment(p[j], p[i], q);
    const e = dist(n, q);
    if (e < d) {
      d = e;
      best = n;
    }
  }
  return best;
}

/** Distance au polygone, négative à l'intérieur. */
export const depthFrom = (p: Pt[], q: Pt): number => (inside(p, q) ? -1 : 1) * dist(nearestOnPolygon(p, q), q);

/** Supprime les points qui s'écartent de moins de tol de la ligne (Douglas-Peucker). */
export function simplify(p: Pt[], tol: number): Pt[] {
  if (p.length < 4) return p;
  let far = 0;
  for (let i = 1; i < p.length; i++) if (dist(p[0], p[i]) > dist(p[0], p[far])) far = i;
  const half = (from: number, to: number): Pt[] => {
    const a = p[from % p.length], b = p[to % p.length];
    let k = -1, d = tol;
    for (let i = from + 1; i < to; i++) {
      const q = p[i % p.length];
      const e = dist(nearestOnSegment(a, b, q), q);
      if (e > d) {
        d = e;
        k = i;
      }
    }
    return k < 0 ? [a] : [...half(from, k), ...half(k, to)];
  };
  return [...half(0, far), ...half(far, p.length)];
}

/** Regroupe des rectangles séparés de moins de gap. */
export function groupRects<T extends Rect>(items: T[], gap: number): (Rect & { items: T[] })[] {
  const size = Math.max(gap * 4, 1e-6);
  const parent = items.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const cells = new Map<string, number[]>();
  items.forEach((r, i) => {
    for (let c = Math.floor((r.x0 - gap) / size); c <= Math.floor((r.x1 + gap) / size); c++)
      for (let l = Math.floor((r.y0 - gap) / size); l <= Math.floor((r.y1 + gap) / size); l++) {
        const key = `${c},${l}`;
        const near = cells.get(key) ?? [];
        for (const j of near) {
          const o = items[j];
          if (r.x0 - gap <= o.x1 && o.x0 - gap <= r.x1 && r.y0 - gap <= o.y1 && o.y0 - gap <= r.y1) parent[find(i)] = find(j);
        }
        near.push(i);
        cells.set(key, near);
      }
  });
  const out = new Map<number, Rect & { items: T[] }>();
  items.forEach((r, i) => {
    const g = out.get(find(i));
    if (!g) out.set(find(i), { x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1, items: [r] });
    else {
      g.x0 = Math.min(g.x0, r.x0);
      g.y0 = Math.min(g.y0, r.y0);
      g.x1 = Math.max(g.x1, r.x1);
      g.y1 = Math.max(g.y1, r.y1);
      g.items.push(r);
    }
  });
  return [...out.values()];
}
