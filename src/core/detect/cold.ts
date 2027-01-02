import { centre, depthFrom, dist, groupRects, nearestOnPolygon, type Pt, type Rect } from '../geometry.ts';
import { clipBox, invert, type Component, type Grid } from '../raster.ts';
import type { Role } from '../roles.ts';
import { NONE, pathCount, type Scene } from '../scene.ts';
import { annotationColors } from './blocks.ts';

/** Porte de meuble froid dessinée ouverte : un battant fin de 60 cm environ. */
const LEAF = { thin: 0.06, min: 0.45, max: 0.85 };
/** Une charnière tous les 1,25 m au plus : les portes vont souvent par deux, dos à dos. */
const PITCH = 1.3;
const MIN_DOORS = 4;

export interface ColdUnit extends Rect {
  /** Place prise devant le meuble par ses portes ouvertes. */
  swing: Rect[];
}

/**
 * Meubles froids à portes. Les portes sont dessinées ouvertes, perpendiculaires à la façade :
 * une file de battants identiques et serrés désigne le meuble qui se trouve derrière.
 */
export function doorUnits(s: Scene, roles: Role[], metresPerUnit: number, zone: Pt[]): ColdUnit[] {
  const u = 1 / metresPerUnit;
  const notes = annotationColors(s);
  const leaves: Rect[] = [], bodies: Rect[] = [];
  for (let i = 0; i < pathCount(s); i++) {
    const role = roles[s.layer[i]];
    if (s.stroke[i] === NONE || notes.has(s.stroke[i]) || (role !== 'gondole' && role !== 'fond' && role !== 'fixe')) continue;
    const r = { x0: s.bbox[4 * i], y0: s.bbox[4 * i + 1], x1: s.bbox[4 * i + 2], y1: s.bbox[4 * i + 3] };
    const w = (r.x1 - r.x0) * metresPerUnit, h = (r.y1 - r.y0) * metresPerUnit;
    const thin = Math.min(w, h), long = Math.max(w, h);
    const leaf = thin > 0.01 && thin <= LEAF.thin && long >= LEAF.min && long <= LEAF.max;
    const body = thin >= 0.65 && thin <= 2.3 && long <= 4.2;
    // Un trait seul n'est ni un battant ni un caisson.
    if ((!leaf && !body) || s.cmdStart[i + 1] - s.cmdStart[i] < 4) continue;
    const c = centre(r), box = clipBox(s, s.clip[i]);
    if (box && (c.x < box[0] || c.x > box[2] || c.y < box[1] || c.y > box[3])) continue;
    if (depthFrom(zone, c) < 4 * u) (leaf ? leaves : bodies).push(r);
  }

  const touch = (a: Rect, b: Rect, gap: number) => a.x0 - gap <= b.x1 && b.x0 - gap <= a.x1 && a.y0 - gap <= b.y1 && b.y0 - gap <= a.y1;
  const found: ColdUnit[] = [];
  for (const row of rows(leaves, u)) {
    const across = row.x1 - row.x0 > row.y1 - row.y0;
    // Le caisson s'arrête à la charnière : il touche un bout des battants et s'étend de l'autre côté.
    const behind = bodies.filter((b) => {
      const [lo, hi, from, to, a, z] = across ? [row.y0, row.y1, b.y0, b.y1, b.x0, b.x1] : [row.x0, row.x1, b.x0, b.x1, b.y0, b.y1];
      const [start, end] = across ? [row.x0, row.x1] : [row.y0, row.y1];
      const near = Math.abs(to - lo) < 0.25 * u || Math.abs(from - hi) < 0.25 * u;
      return near && to - from <= 1.3 * u && z - a >= 1.1 * u && Math.min(z, end) - Math.max(a, start) > 0.5 * (z - a);
    });
    // Des battants pris dans un autre caisson sont des montants d'étagère, pas des portes.
const inside = bodies
      .filter((b) => !behind.includes(b) && (across ? b.y0 < row.y0 + 0.1 * u && b.y1 > row.y1 - 0.1 * u : b.x0 < row.x0 + 0.1 * u && b.x1 > row.x1 - 0.1 * u))
      .reduce((n, b) => n + Math.max(0, across ? Math.min(b.x1, row.x1) - Math.max(b.x0, row.x0) : Math.min(b.y1, row.y1) - Math.max(b.y0, row.y0)), 0);
    const shelves = inside > 0.5 * (across ? row.x1 - row.x0 : row.y1 - row.y0);
    if (behind.length && !shelves) found.push({ ...union(behind), swing: [row] });
  }
  return groupRects(found, 0.35 * u).map((g) => {
    let r = union(g.items);
    const across = r.x1 - r.x0 > r.y1 - r.y0;
    // Les têtes du meuble n'ont pas de portes dans l'alignement : on les ajoute de proche en proche.
    for (let k = 0; k < 4; k++) {
      const heads = bodies.filter((b) => touch(b, r, 0.1 * u) && (across ? b.y0 > r.y0 - 0.15 * u && b.y1 < r.y1 + 0.15 * u : b.x0 > r.x0 - 0.15 * u && b.x1 < r.x1 + 0.15 * u));
      r = union([r, ...heads]);
    }
    return { ...r, swing: g.items.flatMap((f) => f.swing) };
  });
}

const union = (l: Rect[]): Rect => ({
  x0: Math.min(...l.map((r) => r.x0)),
  y0: Math.min(...l.map((r) => r.y0)),
  x1: Math.max(...l.map((r) => r.x1)),
  y1: Math.max(...l.map((r) => r.y1)),
});

/** Files de battants parallèles, calés sur la même façade et régulièrement serrés. */
function rows(leaves: Rect[], u: number): Rect[] {
  const out: Rect[] = [];
  for (const upright of [true, false]) {
    const list = leaves
      .filter((r) => r.y1 - r.y0 > r.x1 - r.x0 === upright)
      .map((r) => (upright ? { t: (r.x0 + r.x1) / 2, a: r.y0, b: r.y1 } : { t: (r.y0 + r.y1) / 2, a: r.x0, b: r.x1 }))
      .sort((p, q) => p.t - q.t);
    const open: { t: number[]; a: number; b: number }[] = [];
    const close = (f: { t: number[]; a: number; b: number }) => {
      const places = f.t.filter((t, i) => !i || t - f.t[i - 1] > 0.05 * u);
      const lo = places[0], hi = places[places.length - 1];
      if (places.length < MIN_DOORS || (hi - lo) / (places.length - 1) > PITCH * u) return;
      out.push(upright ? { x0: lo, x1: hi, y0: f.a, y1: f.b } : { y0: lo, y1: hi, x0: f.a, x1: f.b });
    };
    for (const l of list) {
      const f = open.find((o) => Math.abs(o.a - l.a) < 0.06 * u && Math.abs(o.b - l.b) < 0.06 * u && l.t - o.t[o.t.length - 1] < 1.4 * u);
      if (f) f.t.push(l.t);
      else open.push({ t: [l.t], a: l.a, b: l.b });
    }
    open.forEach(close);
  }
  return out;
}

/**
 * Meubles muraux dessinés d'un simple contour, droits ou en L : une bande fermée, de la
 * profondeur d'un meuble froid, qui longe le mur sans être découpée en éléments de gondole.
 */
export function wallUnits(lines: Grid, metresPerUnit: number, zone: Pt[]): Rect[] {
  const u = 1 / metresPerUnit;
  return invert(lines)
    .components()
    .filter((c) => c.cells.length * 0.01 > 2.5 && c.cells.length * 0.01 < 60)
    .filter((c) => {
      const along = c.cells.filter((_, k) => k % 7 === 0).map((p) => ({ x: lines.x(p % lines.w), y: lines.y((p / lines.w) | 0) }));
      const beside = along.filter((q) => dist(nearestOnPolygon(zone, q), q) < 1.8 * u);
      return beside.length > 0.8 * along.length && along.filter((q) => depthFrom(zone, q) < 0).length > 0.8 * along.length;
    })
    .flatMap((c) => legs(lines, c, metresPerUnit));
}

/** Découpe une bande en une ou deux branches droites ; rien si sa forme n'est pas celle d'un meuble. */
function legs(g: Grid, c: Component, metresPerUnit: number): Rect[] {
  const c0 = g.col(c.x0 + g.cell / 2), r0 = g.row(c.y0 + g.cell / 2);
  const w = Math.round((c.x1 - c.x0) / g.cell), h = Math.round((c.y1 - c.y0) / g.cell);
  const cols = new Uint32Array(w), lines = new Uint32Array(h);
  for (const p of c.cells) {
    cols[(p % g.w) - c0]++;
    lines[((p / g.w) | 0) - r0]++;
  }
  const bands = (n: Uint32Array, full: number) => {
    const out: [number, number][] = [];
    for (let i = 0, start = -1; i <= n.length; i++) {
      const on = i < n.length && n[i] >= 0.6 * full;
      if (on && start < 0) start = i;
      if (!on && start >= 0) {
        out.push([start, i]);
        start = -1;
      }
    }
    return out;
  };
  const deep = (n: number) => n * g.cell * metresPerUnit >= 0.6 && n * g.cell * metresPerUnit <= 1.4;
  const long = (n: number) => n * g.cell * metresPerUnit >= 3;
  // Plus court, c'est un intervalle entre deux meubles ou deux cotes.
  if (Math.max(w, h) * g.cell * metresPerUnit < 8) return [];
  // Le trait du contour occupe une case de chaque côté.
  const out: Rect[] = [];
  let covered = 0;
  const add = (a: number, b: number, y0: number, y1: number) => {
    out.push({ x0: c.x0 + (a - 1) * g.cell, y0: c.y0 + (y0 - 1) * g.cell, x1: c.x0 + (b + 1) * g.cell, y1: c.y0 + (y1 + 1) * g.cell });
    covered += (b - a) * (y1 - y0);
  };
  const upright = long(h) ? bands(cols, h).filter(([a, b]) => deep(b - a)) : [];
  const flat = long(w) ? bands(lines, w).filter(([a, b]) => deep(b - a)) : [];
  if (upright.length + flat.length === 0 || upright.length + flat.length > 3) return [];
  for (const [a, b] of upright) add(a, b, 0, h);
  for (const [a, b] of flat) {
    // Dans un L, la seconde branche s'arrête à la première.
    const left = upright.find(([x]) => x < w / 2), right = upright.find(([x]) => x >= w / 2);
    add(left ? left[1] : 0, right ? right[0] : w, a, b);
  }
  return Math.abs(covered - c.cells.length) < 0.15 * c.cells.length ? out : [];
}
