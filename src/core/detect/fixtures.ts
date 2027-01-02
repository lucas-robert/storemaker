import { centre, depthFrom, groupRects, inside, type Pt, type Rect } from '../geometry.ts';
import { holdsFurniture, type Role } from '../roles.ts';
import type { Scene } from '../scene.ts';
import { invert, type Grid } from '../raster.ts';
import { findBlocks, furnitureLines, moduleHits, neutral, split, strips, type Block } from './blocks.ts';
import { doorUnits, wallUnits } from './cold.ts';
import type { Label } from './texts.ts';

export interface Fixture extends Rect {
  name: string;
  doubt: string;
}

/** Mots qui désignent ce qui ne bouge pas : caisses, froid, stands et comptoirs. */
const FIXED =
  /caisse|stand|[iî]lot|poisson|boucher|charcut|trait(?:eur)?\b|boulang|p[aâ]tiss|sushi|fromag|d[ée]coupe|cave|accueil|man[eè]ge|froid|surgel|cr[eè]merie|vitrine|frais\b|^fruits|l[ée]gumes|saucisson|\bbacs?\b|libre.service|\bls\b|escalier|ascenseur|bassin|vivier/i;

/** Familles de traits, une par bit, pour ne parcourir le plan qu'une fois. */
const OWN = 1, PLAIN = 2, SHELF = 4, SHARED = 8, OTHER = 16;

const frame = (zone: Pt[], margin: number): Rect => ({
  x0: Math.min(...zone.map((p) => p.x)) - margin,
  y0: Math.min(...zone.map((p) => p.y)) - margin,
  x1: Math.max(...zone.map((p) => p.x)) + margin,
  y1: Math.max(...zone.map((p) => p.y)) + margin,
});

/** Libre-service et froid : des meubles tournés vers le client, même quand le contour passe devant. */
const FACING = /\bls\b|libre.service|froid|surgel/i;

const DOUBT = 'Meuble à garder en place ?';

const overlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

const surface = (r: Rect) => (r.x1 - r.x0) * (r.y1 - r.y0);

/** Retire les blocs déjà couverts par un plus grand. */
const outermost = (list: Block[]): Block[] => {
  const out: Block[] = [];
  for (const b of [...list].sort((a, c) => surface(c) - surface(a))) if (!out.some((o) => overlap(o, b) > 0.6 * surface(b))) out.push(b);
  return out;
};

/**
 * Sépare ce qui reste (caisses, froid, stands) des gondoles, qui seront réimplantées.
 * Un meuble des calques fixes est sûr ; un gros meuble ailleurs est signalé en doute.
 */
export function findFixtures(s: Scene, roles: Role[], metresPerUnit: number, zone: Pt[], list: Label[]): Fixture[] {
  const u = 1 / metresPerUnit;
  const near = (r: Rect) => depthFrom(zone, centre(r)) < 0.5 * u;
  const names = list.filter((l) => FIXED.test(l.text) && l.text.length < 40);
  const nameOf = (r: Rect) => {
    const m = 0.6 * u;
    const hit = names.filter((l) => l.x > r.x0 - m && l.x < r.x1 + m && l.y > r.y0 - m && l.y < r.y1 + m);
    return hit.sort((a, b) => b.size - a.size)[0]?.text ?? '';
  };

  const add = (r: Rect, name: string, doubt: string) => out.push({ x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1, name, doubt });
  const taken = (r: Rect, share: number) => out.some((o) => overlap(o, r) > share * Math.min(surface(r), surface(o)));
  const shared = s.layers.map((l, i) => roles[i] === 'masque' && holdsFurniture(l.name));
  const lines = furnitureLines(s, metresPerUnit, frame(zone, 10 * u), (i) => {
    const l = s.layer[i], r = roles[l];
    if (shared[l]) return neutral(s.stroke[i]) ? SHARED : OTHER;
    return r === 'fixe' ? OWN : r === 'fond' ? PLAIN : r === 'gondole' ? SHELF : r === 'masque' || r === 'axe' ? 0 : OTHER;
  });

  const facing = (r: Rect) => {
    const w = (r.x1 - r.x0) * metresPerUnit, h = (r.y1 - r.y0) * metresPerUnit;
    return Math.min(w, h) < 1.5 && Math.max(w, h) > 3 && depthFrom(zone, centre(r)) < 3 * u && FACING.test(nameOf(r));
  };

  // Les caisses bordent la surface de vente : on les prend même si elles en débordent.
  const along = (bits: number, separate: boolean) =>
    groupRects(findBlocks(lines.pick(bits), metresPerUnit, separate).blocks.filter((b) => depthFrom(zone, centre(b)) < 4 * u), 0.25 * u)
      .filter((g) => g.items.reduce((n, b) => n + b.area, 0) >= 1);
  const out: Fixture[] = [];
  for (const g of along(OWN, false)) {
    // Dehors, un siphon ou un petit appareil n'intéresse pas l'implantation.
    const small = Math.max(g.x1 - g.x0, g.y1 - g.y0) < 1.5 * u;
    if (!small || depthFrom(zone, centre(g)) < 0) add(g, nameOf(g), '');
  }

  // La ligne de caisses se poursuit parfois sur un autre calque : même alignement, même profondeur.
  const line = out.filter((o) => depthFrom(zone, centre(o)) > 0);
  for (const g of along(PLAIN, true)) {
    if (depthFrom(zone, centre(g)) <= 0 || taken(g, 0.3)) continue;
    const c = centre(g);
    const next = line.filter((o) => {
      const q = centre(o);
      const like = (a: number, b: number) => a > 0.5 * b && a < 1.7 * b;
      return (Math.abs(c.y - q.y) < 1 * u && like(g.y1 - g.y0, o.y1 - o.y0)) || (Math.abs(c.x - q.x) < 1 * u && like(g.x1 - g.x0, o.x1 - o.x0));
    });
    if (next.length >= 3) add(g, nameOf(g), DOUBT);
  }

  // Des portes de meuble froid ne trompent pas, même si le contour passe devant le meuble.
  const cold = doorUnits(s, roles, metresPerUnit, zone);
  for (const c of cold) if (!taken(c, 0.4)) add(c, nameOf(c), '');
  for (const r of wallUnits(lines.pick(255), metresPerUnit, zone)) {
    if (!taken(r, 0.3) && !cold.some((c) => c.swing.some((d) => overlap(d, r) > 0))) add(r, nameOf(r), DOUBT);
  }

  // Un stand n'est parfois qu'un contour : on prend la forme fermée autour de son nom, avant les meubles qu'elle contient.
  const closed = enclosed(lines.pick(255), zone);
  const stands = closed.components().filter((c) => c.cells.length * 0.01 > 3).flatMap((c) => split(closed, c, metresPerUnit));
  for (const l of names) {
    if (depthFrom(zone, l) > 0) continue;
    const box = stands
      .filter((c) => l.x > c.x0 && l.x < c.x1 && l.y > c.y0 && l.y < c.y1)
      .sort((a, b) => surface(a) - surface(b))[0];
    if (!box) continue;
    const area = box.cells.length * 0.01;
    const narrow = Math.min(box.x1 - box.x0, box.y1 - box.y0) * metresPerUnit <= 1.75;
    if (narrow || area > 150 || area < 0.75 * surface(box) * metresPerUnit ** 2 || taken(box, 0.4)) continue;
    add(box, l.text, DOUBT);
  }

  // Les calques partagés avec des cotes sont lus à part : leurs meubles y sont nets, sans les détails des autres.
  for (const bits of [SHARED, SHELF | PLAIN]) {
    const { blocks, grid } = findBlocks(lines.pick(bits), metresPerUnit);
    const large = outermost(blocks.filter((r) => (near(r) || facing(r)) && r.area >= 3));
    const modules = moduleHits(s, metresPerUnit, large);
    for (const [k, b] of large.entries()) {
      if (taken(b, 0.4) || b.area / (surface(b) * metresPerUnit ** 2) < 0.6) continue;
      const bands = strips(grid, b, metresPerUnit);
      const name = nameOf(b);
      const wide = bands.some((w) => w > 1.75);
      // Des éléments de 1,33 m sur presque toute la longueur trahissent une gondole, même épaissie par ses étiquettes.
      if (modules[k] * 1.33 > 0.6 * b.length && !(name && wide)) continue;
      // Une double face en 80 fait 1,60 m : une bande plus étroite est une gondole, sauf si son nom dit le contraire.
      if (bands.length > 0 && !wide && !(name && modules[k] * 1.33 < 0.3 * b.length)) continue;
      add(b, name, DOUBT);
    }
  }
  return joinIslands(out, 1.7 * u);
}

/**
 * Un îlot de service est fait de comptoirs autour d'un poste de travail. Aucune allée client
 * ne descend sous 1,80 m : ce qui entoure l'îlot de plus près en fait partie.
 */
function joinIslands(list: Fixture[], gap: number): Fixture[] {
  const open = list.filter((f) => f.doubt);
  const groups = groupRects(open, gap).filter((g) => g.items.length > 2 && g.items.some((f) => /^([iî]lot|stand)\b/i.test(f.name)));
  const gone = new Set(groups.flatMap((g) => g.items));
  return [
    ...list.filter((f) => !gone.has(f)),
    ...groups.map(({ items, ...r }) => ({ ...r, name: items.find((f) => /^([iî]lot|stand)\b/i.test(f.name))!.name, doubt: DOUBT })),
  ];
}

/** Ce qu'on ne peut pas atteindre depuis les allées : l'intérieur des formes fermées. */
function enclosed(lines: Grid, zone: Pt[]): Grid {
  const outside = new Uint8Array(lines.data.length);
  for (const c of invert(lines).components()) {
    // Les allées communiquent entre elles ; un stand fermé, même grand, reste à part.
    if (c.cells.length * 0.01 > 200) for (const p of c.cells) outside[p] = 1;
  }
  const mask = lines.blank();
  mask.polygon([zone.flatMap((p) => [p.x, p.y])]);
  for (let i = 0; i < outside.length; i++) if (outside[i]) mask.data[i] = 0;
  return mask.erode(1).dilate(1);
}

/** Un mur dessiné au milieu de la surface de vente mérite un coup d'œil. */
export function innerWalls(s: Scene, roles: Role[], metresPerUnit: number, zone: Pt[]): Rect[] {
  const u = 1 / metresPerUnit;
  const { blocks } = findBlocks(furnitureLines(s, metresPerUnit, frame(zone, 10 * u), (i) => roles[s.layer[i]] === 'mur'), metresPerUnit);
  return blocks
    .filter((b) => b.area >= 0.4 && inside(zone, centre(b)) && depthFrom(zone, centre(b)) < -1 * u)
    .map(({ x0, y0, x1, y1 }) => ({ x0, y0, x1, y1 }));
}
