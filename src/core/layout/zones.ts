import type { Pt, Rect } from '../geometry.ts';
import { isValidated, type Project } from '../project.ts';
import { layOut, many, meet, RULES, type Layout, type Notice, type Side } from './layout.ts';

/** Sens des rangées sur la page. */
export type Direction = 'horizontal' | 'vertical';

/** Une zone à remplir de gondoles, ou une allée à laisser libre : la centrale ou une principale. */
export type ZoneKind = 'gondoles' | 'allee' | 'principale';

const BASE = { gondoles: 'Zone', allee: 'Allée centrale', principale: 'Allée principale' } as const;

/** Un rectangle tracé sur le plan validé, à remplir de gondoles. Coordonnées en unités de page. */
export interface Zone extends Rect {
  id: string;
  name: string;
  kind: ZoneKind;
  direction: Direction;
  /** Largeur visée entre les rangées et minimum des allées transversales, en centimètres. */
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

/** Premier nom libre : « Zone 3 », « Allée centrale 2 ». */
function freeName(p: Project, kind: ZoneKind): string {
  const taken = new Set(p.zones.map((z) => z.name));
  for (let n = 1; ; n++) {
    const name = kind === 'gondoles' || n > 1 ? `${BASE[kind]} ${n}` : BASE[kind];
    if (!taken.has(name)) return name;
  }
}

export function newZone(p: Project, r: Rect, direction: Direction, kind: ZoneKind = 'gondoles'): { project: Project; id: string } {
  const id = `z${p.zones.reduce((n, z) => Math.max(n, Number(z.id.slice(1)) || 0), 0) + 1}`;
  const zone: Zone = { ...ordered(r), id, name: freeName(p, kind), kind, direction, aisle: RULES.targetAisle, cross: RULES.cross, sides: true, pallets: [] };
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
      // Un nom donné d'office suit le type ; un nom choisi reste.
      if (v.kind && v.kind !== z.kind && /^(Zone|Allée centrale|Allée principale)( \d+)?$/.test(z.name)) next.name = freeName(p, v.kind);
      next.name = next.name.trim() || z.name;
      return { ...next, ...ordered(next), aisle: Math.min(RULES.widestTarget, Math.max(RULES.aisle, Math.round(next.aisle))), cross: Math.max(RULES.cross, Math.round(next.cross)) };
    }),
  };
}

export const removeZone = (p: Project, id: string): Project => ({ ...p, zones: p.zones.filter((z) => z.id !== id) });

/** Dernier calcul de chaque zone : renommer une zone ou régler sa voisine ne refait pas tout. */
const known = new Map<string, { key: string; layout: Layout }>();

/**
 * Calcule toutes les zones ; rien tant que le plan n'est pas validé. Chaque zone laisse
 * un passage autour des gondoles de celles tracées avant elle, et n'entre pas dans l'allée centrale.
 */
export function plantAll(p: Project): Map<string, Planted> {
  const out = new Map<string, Planted>();
  if (!isValidated(p)) return out;
  const cm = p.scale * 100;
  const placed: Rect[] = [];
  const aisles = p.zones.filter((z) => z.kind !== 'gondoles');
  for (const z of p.zones) {
    const flip = z.direction === 'vertical' && z.kind === 'gondoles';
    const point = (q: Pt): Pt => {
      const x = (q.x - z.x0) * cm, y = (q.y - z.y0) * cm;
      return flip ? { x: y, y: x } : { x, y };
    };
    const rect = (r: Rect): Rect => {
      const a = point({ x: r.x0, y: r.y0 }), b = point({ x: r.x1, y: r.y1 });
      return { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
    };
    const toPage = (r: Rect): Rect => {
      const q = flip ? { x0: r.y0, y0: r.x0, x1: r.y1, y1: r.x1 } : r;
      return { x0: z.x0 + q.x0 / cm, y0: z.y0 + q.y0 / cm, x1: z.x0 + q.x1 / cm, y1: z.y0 + q.y1 / cm };
    };
    const size = rect(z);
    const posts = p.items.filter((i) => i.kind === 'poteau').map(rect);
    if (z.kind !== 'gondoles') {
      out.set(z.id, { layout: emptyAisle(z.kind, size, posts), toPage });
      continue;
    }
    const input = {
      length: size.x1,
      width: size.y1,
      posts,
      obstacles: [...p.items.filter((i) => i.kind !== 'poteau'), ...placed].map(rect),
      reserved: aisles.map(rect),
      setback: p.walls?.on === false ? RULES.bareSetback : RULES.setback,
      outline: p.outline.map(point),
      aisle: z.aisle,
      cross: z.cross,
      sides: z.sides,
      pallets: z.pallets,
    };
    const key = JSON.stringify(input);
    const last = known.get(z.id);
    const layout = last?.key === key ? last.layout : layOut(input);
    known.set(z.id, { key, layout });
    out.set(z.id, { layout, toPage });
    placed.push(...layout.rows.flatMap((r) => r.runs).map(toPage));
  }
  return out;
}

/** Une allée reste vide : on vérifie seulement sa largeur et ses poteaux. */
function emptyAisle(kind: 'allee' | 'principale', size: Rect, posts: Rect[]): Layout {
  const exposed = posts.filter((q) => meet(q, size));
  const wide = Math.min(size.x1, size.y1);
  const notices: Notice[] = [];
  if (exposed.length) notices.push({ level: 'rouge', text: `${many(exposed.length, 'poteau se trouve', 'poteaux se trouvent')} dans cette allée. Ajuste ses bords.` });
  if (kind === 'principale' && wide < RULES.cross - 1) notices.push({ level: 'rouge', text: `Largeur de ${(wide / 100).toFixed(2).replace('.', ',')} m : une allée principale fait au moins 2,40 m.` });
  if (kind === 'allee' && Math.abs(wide - RULES.centralAisle) > 5) notices.push({ level: 'orange', text: `Largeur de ${(wide / 100).toFixed(2).replace('.', ',')} m, au lieu des 12 m prévus.` });
  return { rows: [], pieces: [], aisles: [], crossings: [], covers: [], exposed, notices };
}

/** Têtes de gondole par univers : les zones de même nom n'en font qu'un. */
export function headsByZone(p: Project, all: Map<string, Planted>): { name: string; heads: number }[] {
  const out = new Map<string, number>();
  for (const z of p.zones) {
    const heads = all.get(z.id)?.layout.pieces.filter((q) => q.kind === 'tete').length;
    if (heads) out.set(z.name, (out.get(z.name) ?? 0) + heads);
  }
  return [...out].map(([name, heads]) => ({ name, heads }));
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
    dropped: l.covers.length,
    narrow: e.filter((q) => q.narrow).length,
    pallets: e.filter((q) => q.pallet).length,
  };
}
