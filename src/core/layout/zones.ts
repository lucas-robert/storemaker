import type { Pt, Rect } from '../geometry.ts';
import { isValidated, type Project } from '../project.ts';
import { layOut, RULES, type Layout, type Side } from './layout.ts';

/** Sens des rangées sur la page. */
export type Direction = 'horizontal' | 'vertical';

/** Un rectangle tracé sur le plan validé, à remplir de gondoles. Coordonnées en unités de page. */
export interface Zone extends Rect {
  id: string;
  direction: Direction;
  /** Largeurs d'allées, en centimètres. */
  aisle: number;
  cross: number;
  sides: boolean;
  /** Faces réservées aux palettes : numéro de rangée à partir de 0, puis a ou b. */
  pallets: string[];
}

export const faceKey = (row: number, side: Side): string => `${row}${side}`;

/** L'implantation d'une zone, rapportée à la page. */
export interface Planted {
  layout: Layout;
  toPage: (r: Rect) => Rect;
}

export function newZone(p: Project, r: Rect, direction: Direction): { project: Project; id: string } {
  const id = `z${p.zones.reduce((n, z) => Math.max(n, Number(z.id.slice(1)) || 0), 0) + 1}`;
  const zone: Zone = { ...ordered(r), id, direction, aisle: RULES.aisle, cross: RULES.cross, sides: true, pallets: [] };
  return { id, project: { ...p, zones: [...p.zones, zone] } };
}

const ordered = (r: Rect): Rect => ({ x0: Math.min(r.x0, r.x1), y0: Math.min(r.y0, r.y1), x1: Math.max(r.x0, r.x1), y1: Math.max(r.y0, r.y1) });

/** Les largeurs demandées ne descendent jamais sous le minimum des règles. */
export function editZone(p: Project, id: string, v: Partial<Omit<Zone, 'id'>>): Project {
  return {
    ...p,
    zones: p.zones.map((z) => {
      if (z.id !== id) return z;
      const next = { ...z, ...v };
      return { ...next, ...ordered(next), aisle: Math.max(RULES.aisle, Math.round(next.aisle)), cross: Math.max(RULES.cross, Math.round(next.cross)) };
    }),
  };
}

export const removeZone = (p: Project, id: string): Project => ({ ...p, zones: p.zones.filter((z) => z.id !== id) });

/** Calcule l'implantation d'une zone ; rien tant que le plan n'est pas validé. */
export function plant(p: Project, z: Zone): Planted | null {
  if (!isValidated(p)) return null;
  const cm = p.scale * 100;
  const flip = z.direction === 'vertical';
  const point = (q: Pt): Pt => {
    const x = (q.x - z.x0) * cm, y = (q.y - z.y0) * cm;
    return flip ? { x: y, y: x } : { x, y };
  };
  const rect = (r: Rect): Rect => {
    const a = point({ x: r.x0, y: r.y0 }), b = point({ x: r.x1, y: r.y1 });
    return { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
  };
  const size = rect(z);
  const pallets = new Set(z.pallets);
  const layout = layOut({
    length: size.x1,
    width: size.y1,
    posts: p.items.filter((i) => i.kind === 'poteau').map(rect),
    obstacles: p.items.filter((i) => i.kind !== 'poteau').map(rect),
    outline: p.outline.map(point),
    aisle: z.aisle,
    cross: z.cross,
    sides: z.sides,
    pallet: (row, side) => pallets.has(faceKey(row, side)),
  });
  const overlap = p.zones.some((o) => o.id !== z.id && o.x0 < z.x1 && z.x0 < o.x1 && o.y0 < z.y1 && z.y0 < o.y1);
  if (overlap) layout.notices.unshift({ level: 'rouge', text: 'Cette zone en recouvre une autre : des gondoles se superposent.' });
  return {
    layout,
    toPage: (r) => {
      const q = flip ? { x0: r.y0, y0: r.x0, x1: r.y1, y1: r.x1 } : r;
      return { x0: z.x0 + q.x0 / cm, y0: z.y0 + q.y0 / cm, x1: z.x0 + q.x1 / cm, y1: z.y0 + q.y1 / cm };
    },
  };
}

export interface Tally {
  rows: number;
  elements: number;
  heads: number;
  cut: number;
  dropped: number;
  narrow: number;
  pallets: number;
}

export function tally(l: Layout): Tally {
  const e = l.pieces.filter((q) => q.kind === 'element');
  return {
    rows: l.rows.filter((r) => r.runs.length).length,
    elements: e.length,
    heads: l.pieces.length - e.length,
    cut: l.pieces.filter((q) => q.cut).length,
    dropped: l.dropped,
    narrow: e.filter((q) => q.narrow).length,
    pallets: e.filter((q) => q.pallet).length,
  };
}
