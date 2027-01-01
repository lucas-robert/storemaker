import { centre, depthFrom, dist, groupRects, type Pt, type Rect } from '../geometry.ts';
import { NONE, pathCount, type Scene } from '../scene.ts';
import type { Role } from '../roles.ts';

export interface Column extends Rect {
  /**
   * sur : dessiné et sur une file. hors-file : dessiné mais isolé.
   * suppose : rien de dessiné, mais deux files s'y croisent.
   */
  state: 'sur' | 'hors-file' | 'suppose';
}

export interface ColumnsResult {
  columns: Column[];
  /** Positions des files, dans le repère tourné de `angle`. */
  files: { u: number[]; v: number[]; angle: number };
}

const MIN = 0.08, MAX = 1.1;

interface Shape extends Rect {
  path: number;
}

const turn = (p: Pt, a: number): Pt => ({ x: p.x * Math.cos(a) + p.y * Math.sin(a), y: -p.x * Math.sin(a) + p.y * Math.cos(a) });

/**
 * Les poteaux sont toujours alignés en file. On s'en sert trois fois : pour écarter
 * ce qui n'en est pas, pour retrouver un poteau rangé dans un autre calque,
 * et pour signaler un croisement de files où rien n'est dessiné.
 */
export function findColumns(s: Scene, roles: Role[], metresPerUnit: number, zone: Pt[], angle = 0): ColumnsResult {
  const u = 1 / metresPerUnit;
  // Une file se prolonge hors de la surface de vente : on regarde plus large pour la trouver.
  const near = (r: Rect) => depthFrom(zone, centre(r)) < 15 * u;
  const beside = (r: Rect) => depthFrom(zone, centre(r)) < 1.5 * u;

  const own: Shape[] = [];
  const axes: Rect[] = [];
  const other: Shape[] = [];
  for (let i = 0; i < pathCount(s); i++) {
    if (s.stroke[i] === NONE && s.fill[i] === NONE) continue;
    const r = { x0: s.bbox[4 * i], y0: s.bbox[4 * i + 1], x1: s.bbox[4 * i + 2], y1: s.bbox[4 * i + 3], path: i };
    if (roles[s.layer[i]] === 'axe') axes.push(r);
    const big = Math.max(r.x1 - r.x0, r.y1 - r.y0) * metresPerUnit;
    if (big > MAX || big === 0) continue;
    (roles[s.layer[i]] === 'poteau' ? own : other).push(r);
  }

  const isColumn = (r: Rect) => {
    const w = (r.x1 - r.x0) * metresPerUnit, h = (r.y1 - r.y0) * metresPerUnit;
    return Math.max(w, h) <= MAX && Math.min(w, h) >= MIN && Math.max(w, h) >= 0.14;
  };

  let found: Rect[] = groupRects(own, 0.04 * u).filter(isColumn).filter(near);
  // Aucun calque de poteaux : on cherche une même petite forme répétée, et les files trieront.
  if (found.length < 3) found = repeated(other.filter(near), metresPerUnit).filter(isColumn);
  found = mergeClose(found, 1.1 * u);

  const at = (r: Rect) => turn(centre(r), angle);
  const tol = 0.35 * u;
  const held = found.filter(beside).map(at);
  const marks = axisMarks(axes, angle, u);
  // Une file compte si elle porte un poteau de la surface de vente, et un second indice : autre poteau ou axe tracé.
  const filesU = files([...found.map((r) => at(r).x), ...marks.u], tol).filter((v) => held.some((p) => Math.abs(p.x - v) <= tol));
  const filesV = files([...found.map((r) => at(r).y), ...marks.v], tol).filter((v) => held.some((p) => Math.abs(p.y - v) <= tol));
  const on = (f: number[], x: number) => f.some((v) => Math.abs(v - x) <= tol);

  const columns: Column[] = found.map((r) => {
    const p = at(r);
    return { x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1, state: on(filesU, p.x) || on(filesV, p.y) ? 'sur' : 'hors-file' };
  });

  const placed = columns.map(at);
  const posts = (axis: 'x' | 'y', v: number) => placed.filter((p) => Math.abs(p[axis] - v) <= tol);
  const inZone = (fu: number, fv: number) => depthFrom(zone, turn({ x: fu, y: fv }, -angle)) < 0;
  /** Une file franche porte un poteau à la moitié au moins de ses croisements dans la zone. */
  const strong = (axis: 'x' | 'y', v: number) => {
    const row = posts(axis, v);
    const cross = axis === 'x' ? filesV.filter((w) => inZone(v, w)) : filesU.filter((w) => inZone(w, v));
    const filled = cross.filter((w) => row.some((p) => Math.abs((axis === 'x' ? p.y : p.x) - w) <= tol));
    return row.length >= 3 && filled.length >= cross.length / 2;
  };
  const strongU = new Set(filesU.filter((v) => strong('x', v)));
  const strongV = new Set(filesV.filter((v) => strong('y', v)));
  const between = (l: number[], x: number) => l.some((v) => v < x - tol) && l.some((v) => v > x + tol);

  for (const fu of filesU)
    for (const fv of filesV) {
      if (!inZone(fu, fv) || placed.some((p) => Math.hypot(p.x - fu, p.y - fv) < 1.2 * u)) continue;
      // Il ne manque que s'il interrompt une file franche, à l'aplomb d'un poteau d'une autre file franche.
      const row = strongV.has(fv) && between(posts('y', fv).map((p) => p.x), fu) && posts('x', fu).some((p) => [...strongV].some((v) => Math.abs(v - p.y) <= tol));
      const col = strongU.has(fu) && between(posts('x', fu).map((p) => p.y), fv) && posts('y', fv).some((p) => [...strongU].some((v) => Math.abs(v - p.x) <= tol));
      if (!row && !col) continue;
      const c = turn({ x: fu, y: fv }, -angle);
      const model = nearest(columns, c);
      const w = model.x1 - model.x0, h = model.y1 - model.y0;
      const hit = lookAround(other, c, w, h, u);
      columns.push(
        hit
          ? { ...hit, state: 'sur' }
          : { x0: c.x - w / 2, y0: c.y - h / 2, x1: c.x + w / 2, y1: c.y + h / 2, state: 'suppose' },
      );
    }
  const kept = columns.filter(beside);
  return { columns: kept, files: { u: filesU, v: filesV, angle } };
}

const nearest = (l: Column[], p: Pt): Column =>
  l.reduce((a, b) => (dist(centre(b), p) < dist(centre(a), p) ? b : a));

/**
 * Un profilé de la taille attendue, dans n'importe quel calque, là où la file en attend un.
 * Il est souvent pris dans le dessin d'un meuble : on le reconnaît à ses deux semelles,
 * deux traits de même largeur séparés de la hauteur du profilé.
 */
function lookAround(shapes: Shape[], c: Pt, w: number, h: number, u: number): Rect | null {
  const reach = 0.5 * u;
  const tol = 0.03 * u;
  const close = shapes.filter((r) => Math.abs((r.x0 + r.x1) / 2 - c.x) < reach + w / 2 && Math.abs((r.y0 + r.y1) / 2 - c.y) < reach + h / 2);
  let best: Rect | null = null;
  const keep = (r: Rect) => {
    if (dist(centre(r), c) <= reach && (!best || dist(centre(r), c) < dist(centre(best), c))) best = r;
  };
  const flat = close.filter((r) => r.y1 - r.y0 < tol && Math.abs(r.x1 - r.x0 - w) < 0.15 * w);
  for (const a of flat)
    for (const b of flat)
      if (Math.abs(b.y1 - a.y0 - h) < 0.1 * h && Math.abs(a.x0 - b.x0) < tol && Math.abs(a.x1 - b.x1) < tol) keep({ x0: a.x0, y0: a.y0, x1: a.x1, y1: b.y1 });
  const upright = close.filter((r) => r.x1 - r.x0 < tol && Math.abs(r.y1 - r.y0 - h) < 0.15 * h);
  for (const a of upright)
    for (const b of upright)
      if (Math.abs(b.x1 - a.x0 - w) < 0.1 * w && Math.abs(a.y0 - b.y0) < tol && Math.abs(a.y1 - b.y1) < tol) keep({ x0: a.x0, y0: a.y0, x1: b.x1, y1: a.y1 });
  return best;
}

/** Positions indiquées par les axes de structure : longues lignes et bulles de repérage. */
function axisMarks(axes: Rect[], angle: number, u: number): { u: number[]; v: number[] } {
  const out = { u: [] as number[], v: [] as number[] };
  for (const r of axes) {
    const w = r.x1 - r.x0, h = r.y1 - r.y0;
    const bubble = w > 0.6 * u && w < 4 * u && Math.abs(w - h) < 0.05 * w;
    const c = turn(centre(r), angle);
    // Une bulle peut nommer une file dans un sens ou dans l'autre : on garde les deux, les poteaux trancheront.
    if (bubble || (Math.abs(angle) < 0.01 && w < 0.05 * u && h > 3 * u)) out.u.push(c.x);
    if (bubble || (Math.abs(angle) < 0.01 && h < 0.05 * u && w > 3 * u)) out.v.push(c.y);
  }
  return out;
}

/** Alignements appuyés sur au moins deux indices. */
function files(values: number[], tol: number): number[] {
  const v = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  for (let i = 0; i < v.length; ) {
    let j = i;
    while (j + 1 < v.length && v[j + 1] - v[j] <= tol) j++;
    if (j - i + 1 >= 2) out.push(v[(i + j) >> 1]);
    i = j + 1;
  }
  return out;
}

function mergeClose(list: Rect[], gap: number): Rect[] {
  // Platines, goussets et habillages entourent souvent le profilé : on garde la forme la plus franche.
  const size = (r: Rect) => Math.min(r.x1 - r.x0, r.y1 - r.y0);
  const sorted = [...list].sort((a, b) => size(b) - size(a));
  const out: Rect[] = [];
  for (const r of sorted) if (!out.some((o) => dist(centre(o), centre(r)) < gap)) out.push({ x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 });
  return out;
}

/** Formes isolées, de même taille, vues au moins six fois. */
function repeated(shapes: Shape[], metresPerUnit: number): Rect[] {
  const groups = new Map<string, Rect[]>();
  for (const g of groupRects(shapes, 0.02 / metresPerUnit)) {
    const w = (g.x1 - g.x0) * metresPerUnit, h = (g.y1 - g.y0) * metresPerUnit;
    if (Math.max(w, h) > MAX || Math.min(w, h) < 0.12 || Math.max(w, h) / Math.min(w, h) > 3) continue;
    const key = `${Math.round(w * 50)}x${Math.round(h * 50)}`;
    groups.set(key, [...(groups.get(key) ?? []), g]);
  }
  const best = [...groups.values()].filter((g) => g.length >= 6).sort((a, b) => b.length - a.length)[0];
  return best ?? [];
}
