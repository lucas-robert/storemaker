import { dist, inside, nearestOnSegment, type Pt, type Rect } from '../geometry.ts';
import { placeCuts, placeRows, segmentLength, type Edge, type Segment } from './solve.ts';

/** Règles d'implantation, en centimètres. Voir docs/regles-implantation.md. */
export const RULES = {
  element: 133,
  /** Éléments plus étroits admis pour finir une rangée. */
  fillers: [100, 66],
  face: 50,
  palletFace: 80,
  head: 50,
  mostPerFace: 15,
  aisle: 180,
  /** Largeur visée par défaut, et la plus grande que l'on peut demander. */
  targetAisle: 200,
  widestTarget: 300,
  palletAisle: 220,
  cross: 240,
  /** Gondole murale et allée de pourtour. */
  setback: 50 + 240,
  /** Pourtour seul, quand les murs restent nus. */
  bareSetback: 240,
  /** Largeur prévue de l'allée centrale. */
  centralAisle: 1200,
  /** Passage gardé autour des meubles fixes, murs et issues. */
  clearance: 180,
  /** Sous 20 cm, un habillage remplace l'élément devant le poteau. Un centimètre de marge pour les arrondis. */
  minDepth: 19,
  /** Un bout de rangée plus court ne vaut pas deux têtes. */
  shortest: 2,
} as const;

export type Side = 'a' | 'b';

/**
 * Une zone dans son propre repère, en centimètres : x dans le sens des rangées, y en travers.
 * Le moteur ne connaît ni la page, ni l'écran.
 */
export interface LayoutInput {
  length: number;
  width: number;
  posts: Rect[];
  obstacles: Rect[];
  /** Surfaces sans gondoles mais que l'on peut border, comme l'allée centrale. */
  reserved: Rect[];
  /** Distance à garder le long du contour. */
  setback: number;
  /** Contour de la surface de vente ; vide s'il n'y a pas à en tenir compte. */
  outline: Pt[];
  /** Largeur d'allée visée ; le plancher reste celui des règles. */
  aisle: number;
  cross: number;
  /** Vrai si la zone comprend une allée de chaque côté. */
  sides: boolean;
  /** Faces réservées aux palettes : numéro de rangée à partir de 0, puis a ou b. */
  pallets: string[];
}

export interface Piece extends Rect {
  kind: 'element' | 'tete';
  row: number;
  side: Side | null;
  pallet: boolean;
  /** Moins profond à cause d'un poteau. */
  cut: boolean;
  /** Moins large, pour finir la rangée. */
  narrow: boolean;
}

export interface Row {
  from: number;
  faces: [number, number];
  /** Emprises au sol, têtes comprises. */
  runs: Rect[];
}

export interface Notice {
  level: 'rouge' | 'orange';
  text: string;
}

export interface Layout {
  rows: Row[];
  pieces: Piece[];
  /** Largeurs des allées entre rangées voisines, dans l'ordre. */
  aisles: { from: number; to: number }[];
  crossings: { from: number; to: number }[];
  /** Habillages, là où un poteau ne laisse pas assez de profondeur à un élément ou une tête. */
  covers: Rect[];
  /** Poteaux restés hors des rangées. */
  exposed: Rect[];
  notices: Notice[];
}

const m = (cm: number) => (cm / 100).toFixed(2).replace('.', ',');
export const many = (n: number, one: string, more: string) => `${n} ${n > 1 ? more : one}`;
const grow = (r: Rect, by: number): Rect => ({ x0: r.x0 - by, y0: r.y0 - by, x1: r.x1 + by, y1: r.y1 + by });
export const meet = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const contains = (a: Rect, b: Rect) => a.x0 <= b.x0 && a.y0 <= b.y0 && a.x1 >= b.x1 && a.y1 >= b.y1;
const outward = (r: Rect): Rect => ({ x0: Math.floor(r.x0 + 1e-6), y0: Math.floor(r.y0 + 1e-6), x1: Math.ceil(r.x1 - 1e-6), y1: Math.ceil(r.y1 - 1e-6) });

/** Distance d'un rectangle à un segment, nulle s'ils se touchent. */
export function rectToSegment(r: Rect, a: Pt, b: Pt): number {
  // Partie du segment située dans le rectangle (Liang-Barsky).
  let t0 = 0, t1 = 1;
  const clip = (d: number, lo: number, hi: number) => {
    if (!d) return lo <= 0 && hi >= 0;
    const u = lo / d, v = hi / d;
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
    return t0 <= t1;
  };
  if (clip(b.x - a.x, r.x0 - a.x, r.x1 - a.x) && clip(b.y - a.y, r.y0 - a.y, r.y1 - a.y)) return 0;
  const toRect = (p: Pt) => Math.hypot(Math.max(r.x0 - p.x, 0, p.x - r.x1), Math.max(r.y0 - p.y, 0, p.y - r.y1));
  let d = Math.min(toRect(a), toRect(b));
  for (const c of [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }]) d = Math.min(d, dist(c, nearestOnSegment(a, b, c)));
  return d;
}

export function layOut(z: LayoutInput): Layout {
  const none: Layout = { rows: [], pieces: [], aisles: [], crossings: [], covers: [], exposed: [], notices: [] };
  const refuse = (text: string, exposed: Rect[] = []): Layout => ({ ...none, exposed, notices: [{ level: 'rouge', text }] });
  const length = Math.floor(z.length + 1e-6), width = Math.floor(z.width + 1e-6);
  const zone: Rect = { x0: 0, y0: 0, x1: length, y1: width };
  const posts = z.posts.map(outward).filter((p) => meet(p, zone));
  const near = z.obstacles.map((o) => grow(outward(o), RULES.clearance)).filter((o) => meet(o, zone));
  const reserved = z.reserved.map(outward).filter((r) => meet(r, zone));
  const o = z.outline;
  const pallet = (row: number, side: Side) => z.pallets.includes(`${row}${side}`);

  /** Vrai si un meuble peut occuper ce rectangle. */
  const free = (r: Rect): boolean => {
    if (near.some((n) => meet(n, r)) || reserved.some((n) => meet(n, r))) return false;
    if (o.length < 3) return true;
    if (!inside(o, { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 })) return false;
    for (let i = 0, j = o.length - 1; i < o.length; j = i++) if (rectToSegment(r, o[j], o[i]) < z.setback - 1) return false;
    return true;
  };
  const lineFree = (along: 'x' | 'y', at: number): boolean => {
    for (let t = 0; t < (along === 'x' ? length : width); t += 20) {
      const r = along === 'x' ? { x0: t, y0: at, x1: t, y1: at } : { x0: at, y0: t, x1: at, y1: t };
      if (free(r)) return true;
    }
    return false;
  };
  const scan = (along: 'x' | 'y', size: number): [number, number] | null => {
    let lo = 0, hi = size;
    while (lo <= size && !lineFree(along, lo)) lo++;
    if (lo > size) return null;
    while (hi > lo && !lineFree(along, hi)) hi--;
    return [lo, hi];
  };
  const rowsIn = scan('x', width), cutsIn = rowsIn && scan('y', length);
  if (!rowsIn || !cutsIn) return refuse('Aucune place pour une gondole ici : la zone est hors du contour, ou trop près des murs et des meubles fixes.');

  // Un poteau collé à un mur ou à un meuble fixe ne peut pas être dans une rangée : il ne cale rien.
  const held = posts.filter(free);
  const faces = (n: number): [number, number] => [pallet(n, 'a') ? RULES.palletFace : RULES.face, pallet(n, 'b') ? RULES.palletFace : RULES.face];
  const side = (at: number, relaxed: boolean): Edge => ({ min: z.sides && !relaxed ? Math.max(at, RULES.aisle) : at, want: z.sides && !relaxed ? Math.max(at, z.aisle) : at, aisle: z.sides });
  const rowsFor = (list: Rect[], left: boolean, right: boolean) =>
    placeRows({
      size: width,
      posts: list.map((p) => ({ from: Math.max(p.y0, rowsIn[0]), to: Math.min(p.y1, rowsIn[1]) })).filter((p) => p.to > p.from),
      start: side(rowsIn[0], left),
      end: side(width - rowsIn[1], right),
      faces,
      gap: (n) => ({ min: RULES.aisle, want: pallet(n - 1, 'b') || pallet(n, 'a') ? Math.max(z.aisle, RULES.palletAisle) : z.aisle }),
      minDepth: RULES.minDepth,
    });

  const needed = (z.sides ? Math.max(rowsIn[0], RULES.aisle) + Math.max(width - rowsIn[1], RULES.aisle) : rowsIn[0] + width - rowsIn[1]) + faces(0)[0] + faces(0)[1];
  if (width < needed) return refuse(`Zone trop étroite : il faut au moins ${m(needed)} m en travers des rangées, elle en fait ${m(width)}.`);
  // Un poteau tout près du bord oblige à y mettre une rangée : l'allée passe alors en dehors de la zone.
  const tries: [boolean, boolean][] = z.sides && held.length ? [[false, false], [true, false], [false, true], [true, true]] : [[false, false]];
  const solve = (list: Rect[]) => {
    for (const [l, r] of tries) {
      const found = rowsFor(list, l, r);
      if (found) return found;
    }
    return null;
  };
  const starts = solve(held);
  if (!starts) {
    const order = [...held].sort((a, b) => a.y1 - b.y1);
    let lo = 0, hi = order.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (solve(order.slice(0, mid))) lo = mid;
      else hi = mid;
    }
    return refuse('Les poteaux sont placés de telle façon qu’il en resterait un dans une allée, entouré en rouge. Change le sens des rangées, ou découpe la zone en deux.', [order[hi - 1]]);
  }
  const cutsProblem = {
    size: length, from: cutsIn[0], to: cutsIn[1], posts: held.map((p) => ({ from: p.x0, to: p.x1 })),
    cross: z.cross, element: RULES.element, fillers: [...RULES.fillers], head: RULES.head, most: RULES.mostPerFace,
  };
  const segments = placeCuts(cutsProblem);
  if (!segments) {
    const least = 2 * RULES.head + RULES.element;
    return refuse(
      cutsIn[1] - cutsIn[0] < least
        ? `Zone trop courte : il faut au moins ${m(least)} m libres dans le sens des rangées.`
        : 'Aucune allée transversale ne passe entre les poteaux. Change le sens des rangées, ou découpe la zone en deux.',
    );
  }

  const out: Layout = { ...none, rows: [], pieces: [], covers: [], notices: [] };
  let trimmed = false;
  starts.forEach((from, n) => {
    const row: Row = { from, faces: faces(n), runs: [] };
    for (const s of segments) {
      const runs = fillSegment(s, from, row.faces, free);
      if (runs.length !== 1 || runs[0].x1 - runs[0].x0 !== segmentLength(RULES, s)) trimmed = true;
      for (const r of runs) {
        row.runs.push({ x0: r.x0, y0: from, x1: r.x1, y1: from + row.faces[0] + row.faces[1] });
        furnish(r, n, row, posts, out);
      }
    }
    out.rows.push(row);
  });
  if (!out.pieces.length) return refuse('Aucune rangée ne tient ici : les meubles fixes et les murs laissent trop peu de place.');
  out.aisles = out.rows.slice(1).map((r, i) => ({ from: out.rows[i].from + out.rows[i].faces[0] + out.rows[i].faces[1], to: r.from }));
  out.crossings = segments.slice(1).map((s, i) => ({ from: segments[i].from + segmentLength(RULES, segments[i]), to: s.from }));
  out.exposed = posts.filter((p) => {
    const seen = { x0: Math.max(p.x0, 0), y0: Math.max(p.y0, 0), x1: Math.min(p.x1, length), y1: Math.min(p.y1, width) };
    return !out.rows.some((r) => r.runs.some((q) => contains(q, seen))) && !against(p, z.obstacles, o);
  });

  const warn = (level: Notice['level'], text: string) => out.notices.push({ level, text });
  if (out.exposed.length)
    warn('rouge', `${many(out.exposed.length, 'poteau reste', 'poteaux restent')} hors des rangées, trop près d’un mur, d’un meuble fixe ou du bout de la zone. Ajuste la zone autour.`);
  const last = out.rows[out.rows.length - 1];
  const edges = [starts[0], width - last.from - last.faces[0] - last.faces[1]];
  if (z.sides) for (const [i, e] of edges.entries()) if (e < RULES.aisle) warn('orange', `Un poteau impose une rangée à ${m(e)} m du bord de la zone (${i ? 'dernière' : 'première'} rangée). Garde ${m(RULES.aisle - e)} m libres à côté.`);
  const tight = out.aisles.filter((a, i) => a.to - a.from < RULES.palletAisle && (pallet(i, 'b') || pallet(i + 1, 'a')));
  if (tight.length) warn('orange', `${many(tight.length, 'allée devant palettes fait', 'allées devant palettes font')} moins de ${m(RULES.palletAisle)} m (${m(Math.min(...tight.map((a) => a.to - a.from)))} m au plus étroit).`);
  if (trimmed) warn('orange', 'Des rangées sont raccourcies ou retirées autour des murs, des issues, des meubles fixes, des allées ou des gondoles voisines.');
  return out;
}

/** Vrai si le poteau est pris dans un mur ou un meuble fixe, ou collé contre. */
function against(p: Rect, obstacles: Rect[], outline: Pt[]): boolean {
  const g = grow(p, 30);
  if (obstacles.some((q) => meet(q, g))) return true;
  if (outline.length < 3) return false;
  if (!inside(outline, { x: (p.x0 + p.x1) / 2, y: (p.y0 + p.y1) / 2 })) return true;
  return outline.some((b, i) => rectToSegment(p, outline[(i + outline.length - 1) % outline.length], b) < 30);
}

interface Run {
  x0: number;
  x1: number;
  /** Largeurs des éléments, têtes non comprises. */
  widths: number[];
}

/** Garde les éléments posables d'un tronçon, et remet une tête à chaque bout de ce qui reste. */
function fillSegment(s: Segment, y: number, faces: [number, number], free: (r: Rect) => boolean): Run[] {
  const y1 = y + faces[0] + faces[1];
  const ok = (x0: number, x1: number) => free({ x0, y0: y, x1, y1 });
  const widths = [...Array<number>(s.full).fill(RULES.element), ...(s.filler ? [s.filler] : [])];
  const whole = { x0: s.from, x1: s.from + segmentLength(RULES, s), widths };
  if (ok(whole.x0, whole.x1)) return [whole];
  const at = [s.from + RULES.head];
  for (const w of widths) at.push(at[at.length - 1] + w);
  const good = widths.map((_, i) => ok(at[i], at[i + 1]));
  const out: Run[] = [];
  for (let i = 0; i < widths.length; i++) {
    if (!good[i]) continue;
    let j = i;
    while (j + 1 < widths.length && good[j + 1]) j++;
    let a = i, b = j;
    const next = j;
    while (a <= b && !ok(at[a] - RULES.head, at[a])) a++;
    while (b >= a && !ok(at[b + 1], at[b + 1] + RULES.head)) b--;
    if (b - a + 1 >= RULES.shortest) out.push({ x0: at[a] - RULES.head, x1: at[b + 1] + RULES.head, widths: widths.slice(a, b + 1) });
    i = next;
  }
  return out;
}

/** Pose les éléments et les têtes d'un tronçon, en creusant ceux qui rencontrent un poteau. */
function furnish(r: Run, row: number, { from, faces }: Row, posts: Rect[], out: Layout): void {
  const spine = from + faces[0], end = spine + faces[1];
  const put = (p: Piece, toward: 'x0' | 'x1' | 'y0' | 'y1') => {
    const full = { ...p };
    for (const q of posts) {
      if (!meet(q, full)) continue;
      // Le côté de l'allée ne bouge pas, c'est le fond de l'élément qui recule devant le poteau.
      if (toward === 'y0') p.y1 = Math.min(p.y1, q.y0);
      else if (toward === 'y1') p.y0 = Math.max(p.y0, q.y1);
      else if (toward === 'x0') p.x1 = Math.min(p.x1, q.x0);
      else p.x0 = Math.max(p.x0, q.x1);
      p.cut = true;
    }
    const depth = toward[0] === 'y' ? p.y1 - p.y0 : p.x1 - p.x0;
    if (depth >= RULES.minDepth) out.pieces.push(p);
    else out.covers.push({ x0: full.x0, y0: full.y0, x1: full.x1, y1: full.y1 });
  };
  let x = r.x0 + RULES.head;
  for (const w of r.widths) {
    const base = { kind: 'element' as const, row, x0: x, x1: x + w, cut: false, narrow: w < RULES.element };
    put({ ...base, side: 'a', pallet: faces[0] > RULES.face, y0: from, y1: spine }, 'y0');
    put({ ...base, side: 'b', pallet: faces[1] > RULES.face, y0: spine, y1: end }, 'y1');
    x += w;
  }
  const head = { kind: 'tete' as const, row, side: null, pallet: false, cut: false, narrow: false, y0: from, y1: end };
  put({ ...head, x0: r.x0, x1: r.x0 + RULES.head }, 'x0');
  put({ ...head, x0: r.x1 - RULES.head, x1: r.x1 }, 'x1');
}
