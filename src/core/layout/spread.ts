import { UNIVERSES, type Family, type Universe } from '../families.ts';
import { centre, type Pt, type Rect } from '../geometry.ts';
import type { Project } from '../project.ts';
import { proposeAisle } from './central.ts';
import { plantWalls, type WallPiece } from './walls.ts';
import { faceKey, plantAll, type Planted, type Zone } from './zones.ts';

/** Une murale suit la gondole la plus proche, pas au-delà de cette distance, en mètres. */
const WALL_REACH = 6;

/** Ce que porte chaque élément posé. */
export interface Spread {
  /** Famille de chaque pièce d'une zone, dans l'ordre de `layout.pieces` ; null si elle est libre. */
  zones: Map<string, (string | null)[]>;
  /** Famille de chaque gondole murale. */
  walls: (string | null)[];
  /** Éléments demandés qui n'ont pas trouvé de place, par famille. */
  missing: Map<string, number>;
  /** Éléments d'une famille sur palettes posés sur moins de 80 cm, par famille. */
  shallow: Map<string, number>;
  /** Éléments sans famille. */
  free: number;
  /** Familles non placées faute d'univers. */
  homeless: string[];
  /** Vrai si rien ne dit de quel côté sont la droite et la gauche. */
  lost: boolean;
  /** Tronçons d'une même famille, pour écrire son nom sur le plan. */
  blocks: { family: string; box: Rect }[];
}

interface Slot {
  box: Rect;
  zone: string | null;
  index: number;
  /** Ligne de gondoles continue, pour regrouper les noms. */
  line: string;
  /** Face à passer en 80 cm si une famille sur palettes s'y trouve. */
  face: string;
  deep: boolean;
}

interface Axis {
  /** Sens de la marche en entrant, et la droite de qui entre. */
  ahead: Pt;
  right: Pt;
  from: Pt;
  /** Milieu de l'allée centrale. */
  middle: Pt;
}

const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const minus = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const sign = (v: number) => (v < 0 ? -1 : 1);
const gap = (a: Rect, b: Rect) => Math.hypot(Math.max(a.x0 - b.x1, 0, b.x0 - a.x1), Math.max(a.y0 - b.y1, 0, b.y0 - a.y1));

/** On entre par le petit côté de l'allée centrale le plus proche de l'entrée. */
function axisOf(p: Project): Axis | null {
  const entry = p.items.find((i) => i.kind === 'entree' && !i.doubt);
  const aisle = entry && (p.zones.find((z) => z.kind === 'allee') ?? proposeAisle(p));
  if (!entry || !aisle) return null;
  const from = centre(entry), middle = centre(aisle);
  const x = Math.max(aisle.x0 - from.x, from.x - aisle.x1), y = Math.max(aisle.y0 - from.y, from.y - aisle.y1);
  const ahead = y >= x ? { x: 0, y: sign(middle.y - from.y) } : { x: sign(middle.x - from.x), y: 0 };
  // L'axe vertical de la page descend : la droite se trouve en tournant dans le sens des aiguilles d'une montre.
  return { ahead, right: { x: -ahead.y, y: ahead.x }, from, middle };
}

/** Univers écrit dans le nom d'une zone : « Épicerie 2 » est réservée à l'épicerie. */
export function universeOf(name: string): Universe | null {
  const words = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z]+/);
  return UNIVERSES.find((u) => words.some((w) => w === u.id || `${w}s` === u.id || w === `${u.id}s`))?.id ?? null;
}

/**
 * Éléments d'une zone dans l'ordre où l'on remplit : de l'entrée vers le fond, et de l'allée
 * centrale vers les murs. Une ligne sur deux se parcourt à l'envers, pour qu'une famille
 * qui déborde continue juste en face.
 */
function slotsOf(z: Zone, { layout, toPage }: Planted, axis: Axis | null): Slot[] {
  const flip = z.direction === 'vertical';
  const along: Pt = flip ? { x: 0, y: 1 } : { x: 1, y: 0 }, across: Pt = flip ? { x: 1, y: 0 } : { x: 0, y: 1 };
  const ahead = axis?.ahead ?? across;
  const aside = axis ? minus(centre(z), axis.middle) : { x: 1, y: 1 };
  const parallel = Math.abs(dot(along, ahead)) > 0.5;
  const sAlong = sign(dot(along, parallel ? ahead : aside)), sAcross = sign(dot(across, parallel ? aside : ahead));
  const lines = new Map<string, { segment: number; rank: number; list: { at: number; slot: Slot }[] }>();
  layout.pieces.forEach((q, index) => {
    if (q.kind !== 'element' || !q.side) return;
    const x = (q.x0 + q.x1) / 2;
    const segment = sAlong * layout.crossings.filter((c) => (c.from + c.to) / 2 < x).length;
    const rank = sAcross * (2 * q.row + (q.side === 'b' ? 1 : 0));
    const key = parallel ? `${segment}/${rank}` : `${rank}`;
    const line = lines.get(key) ?? { segment: parallel ? segment : 0, rank, list: [] };
    line.list.push({ at: sAlong * x, slot: { box: toPage(q), zone: z.id, index, line: `${z.id}/${key}`, face: faceKey(q.row, q.side), deep: q.pallet } });
    lines.set(key, line);
  });
  return [...lines.values()]
    .sort((a, b) => a.segment - b.segment || a.rank - b.rank)
    .flatMap(({ list }, n) => list.sort((a, b) => (n % 2 ? b.at - a.at : a.at - b.at)).map((e) => e.slot));
}

/** Les éléments les plus proches de l'entrée, jusqu'au compte demandé. Une murale suit sa gondole. */
function frontOf(list: Slot[], need: number, axis: Axis, scale: number): Set<Slot> {
  const groups: { depth: number; slots: Slot[] }[] = [];
  for (const s of list) {
    if (s.zone || !groups.length) groups.push({ depth: Math.round((dot(minus(centre(s.box), axis.from), axis.ahead) * scale) / 1.33), slots: [s] });
    else groups[groups.length - 1].slots.push(s);
  }
  groups.sort((a, b) => a.depth - b.depth);
  const out = new Set<Slot>();
  for (const g of groups) {
    if (out.size >= need) break;
    for (const s of g.slots) out.add(s);
  }
  return out;
}

/** Familles d'un univers, celles sur palettes d'abord : elles se partagent ainsi les mêmes faces en 80 cm. */
const ofUniverse = (list: Family[], u: Universe) => {
  const own = list.filter((f) => f.universe === u && f.elements);
  return [...own.filter((f) => f.pallet), ...own.filter((f) => !f.pallet)];
};

/**
 * Donne une famille à chaque élément. Une zone qui porte le nom d'un univers lui est réservée ;
 * les autres se remplissent par côté, dans l'ordre des univers depuis l'entrée.
 */
export function spread(p: Project, all: Map<string, Planted>, walls: WallPiece[]): Spread {
  const axis = axisOf(p);
  const shelves = p.zones.filter((z) => z.kind === 'gondoles' && all.get(z.id)?.layout.pieces.length);
  const slots = new Map(shelves.map((z) => [z.id, slotsOf(z, all.get(z.id)!, axis)]));
  const every = [...slots.values()].flat();

  // Chaque murale passe juste après la gondole qu'elle regarde : elle prend la même famille.
  const facing = new Map<Slot, { slot: Slot; d: number }[]>();
  walls.forEach((w, index) => {
    let best: Slot | null = null, d = WALL_REACH / p.scale;
    for (const s of every) {
      const g = gap(s.box, w);
      if (g < d) [best, d] = [s, g];
    }
    if (best) facing.set(best, [...(facing.get(best) ?? []), { d, slot: { box: w, zone: null, index, line: `m${w.run}`, face: '', deep: false } }]);
  });
  const sequence = (zones: Zone[]) =>
    zones.flatMap((z) => slots.get(z.id)!).flatMap((s) => [s, ...(facing.get(s) ?? []).sort((a, b) => a.d - b.d).map((f) => f.slot)]);

  const out: Spread = {
    zones: new Map(shelves.map((z) => [z.id, all.get(z.id)!.layout.pieces.map(() => null)])),
    walls: walls.map(() => null),
    missing: new Map(), shallow: new Map(), free: 0, blocks: [],
    homeless: p.families.filter((f) => f.elements && !f.universe).map((f) => f.id),
    lost: false,
  };
  const left = new Map(p.families.map((f) => [f.id, f.elements ?? 0]));
  /** Remplit une suite d'éléments et rend ceux qui restent libres. */
  const fill = (list: Slot[], queue: Family[]): Slot[] => {
    let n = 0;
    let last: { family: string; line: string; box: Rect } | null = null;
    for (const [i, s] of list.entries()) {
      while (n < queue.length && !left.get(queue[n].id)) n++;
      const f = queue[n];
      if (!f) return list.slice(i);
      left.set(f.id, left.get(f.id)! - 1);
      if (f.pallet && !s.deep) out.shallow.set(f.id, (out.shallow.get(f.id) ?? 0) + 1);
      if (!s.zone) {
        out.walls[s.index] = f.id;
        continue;
      }
      out.zones.get(s.zone)![s.index] = f.id;
      if (last && last.family === f.id && last.line === s.line && gap(last.box, s.box) < 0.02 / p.scale) {
        const b = last.box;
        Object.assign(b, { x0: Math.min(b.x0, s.box.x0), y0: Math.min(b.y0, s.box.y0), x1: Math.max(b.x1, s.box.x1), y1: Math.max(b.y1, s.box.y1) });
      } else {
        last = { family: f.id, line: s.line, box: { ...s.box } };
        out.blocks.push(last);
      }
    }
    return [];
  };

  // De l'entrée vers le fond ; à profondeur voisine, en s'éloignant de l'allée centrale.
  const depth = (z: Zone) => (axis ? Math.round((Math.min(dot(minus({ x: z.x0, y: z.y0 }, axis.from), axis.ahead), dot(minus({ x: z.x1, y: z.y1 }, axis.from), axis.ahead)) * p.scale) / 3) : 0);
  const lateral = (z: Zone) => (axis ? dot(minus(centre(z), axis.middle), axis.right) : 0);
  const sorted = [...shelves].sort((a, b) => depth(a) - depth(b) || Math.abs(lateral(a)) - Math.abs(lateral(b)));
  const follows = (z: Zone) => !!axis && (z.direction === 'horizontal') === (axis.ahead.x !== 0);
  /**
   * Des rangées en travers se remplissent l'une après l'autre. Des rangées qui suivent l'allée
   * centrale se coupent en profondeur : le premier univers prend le devant de toutes, et ainsi de suite.
   */
  const fillSide = (zones: Zone[], universes: Family[][]) => {
    for (let i = 0; i < zones.length; ) {
      let j = i + 1;
      if (!follows(zones[i])) fill(sequence([zones[i]]), universes.flat());
      else {
        while (j < zones.length && follows(zones[j]) && depth(zones[j]) === depth(zones[i])) j++;
        let rest = sequence(zones.slice(i, j));
        for (const queue of universes) {
          const need = queue.reduce((n, f) => n + left.get(f.id)!, 0);
          if (!need || !rest.length) continue;
          const band = frontOf(rest, need, axis!, p.scale);
          const free = new Set(fill(rest.filter((s) => band.has(s)), queue));
          rest = rest.filter((s) => !band.has(s) || free.has(s));
        }
      }
      i = j;
    }
  };
  for (const u of UNIVERSES) fill(sequence(sorted.filter((z) => universeOf(z.name) === u.id)), ofUniverse(p.families, u.id));
  const open = sorted.filter((z) => !universeOf(z.name));
  if (axis)
    for (const side of ['droite', 'gauche'] as const)
      fillSide(open.filter((z) => (lateral(z) >= 0) === (side === 'droite')), UNIVERSES.filter((u) => u.side === side).map((u) => ofUniverse(p.families, u.id)));
  out.lost = !axis && open.length > 0;

  for (const [id, n] of left) if (n) out.missing.set(id, n);
  out.free = every.length + walls.length - [...out.zones.values(), out.walls].flat().filter(Boolean).length;
  return out;
}

/**
 * Lance la répartition : passe en 80 cm les faces qui reçoivent des palettes, et les autres en 50.
 * Une face plus profonde peut changer le nombre de rangées, donc on recommence jusqu'à ce que rien ne bouge.
 */
export function spreadFamilies(p: Project): Project {
  const walls = plantWalls(p);
  const deep = new Set(p.families.filter((f) => f.pallet).map((f) => f.id));
  const plain = (q: Project): Project => ({ ...q, spread: true, zones: q.zones.map((z) => (z.pallets.length ? { ...z, pallets: [] } : z)) });
  let now = plain(p);
  /** Zones où les poteaux ne laissent pas passer de face en 80 cm. */
  const stuck = new Set<string>();
  for (let turn = 0; turn < 30; turn++) {
    const all = plantAll(now);
    const failed = now.zones.filter((z) => z.pallets.length && !all.get(z.id)?.layout.pieces.length);
    if (failed.length) {
      for (const z of failed) stuck.add(z.id);
      now = { ...now, zones: now.zones.map((z) => (stuck.has(z.id) ? { ...z, pallets: [] } : z)) };
      continue;
    }
    const got = spread(now, all, walls);
    let moved = false;
    const zones = now.zones.map((z) => {
      const held = got.zones.get(z.id);
      if (!held || stuck.has(z.id)) return z;
      const pieces = all.get(z.id)!.layout.pieces;
      const keys = new Set(held.flatMap((f, i) => (f && deep.has(f) ? [faceKey(pieces[i].row, pieces[i].side!)] : [])));
      // Si deux calculs se renvoient la balle, on ne fait plus qu'ajouter des faces.
      if (turn > 5) for (const k of z.pallets) keys.add(k);
      const next = [...keys].sort();
      if (next.join() === z.pallets.join()) return z;
      moved = true;
      return { ...z, pallets: next };
    });
    if (!moved) break;
    now = { ...now, zones };
  }
  return now;
}
