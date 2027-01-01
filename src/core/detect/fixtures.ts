import { centre, depthFrom, groupRects, inside, type Pt, type Rect } from '../geometry.ts';
import type { Role } from '../roles.ts';
import type { Scene } from '../scene.ts';
import { Grid, invert } from '../raster.ts';
import { visibleLines } from '../visible.ts';
import { annotationColors, findBlocks, moduleHits, split, strips, type Block } from './blocks.ts';
import type { Label } from './texts.ts';

export interface Fixture extends Rect {
  name: string;
  doubt: string;
}

/** Mots qui désignent ce qui ne bouge pas : caisses, froid, stands et comptoirs. */
const FIXED =
  /caisse|stand|[iî]lot|poisson|boucher|charcut|trait(?:eur)?\b|boulang|p[aâ]tiss|sushi|fromag|d[ée]coupe|cave|accueil|man[eè]ge|froid|surgel|cr[eè]merie|vitrine|frais\b|escalier|ascenseur|bassin|vivier/i;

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

  // Les caisses bordent la surface de vente : on les prend même si elles en débordent.
  const own = findBlocks(s, metresPerUnit, (i) => roles[s.layer[i]] === 'fixe', false).blocks.filter((b) => depthFrom(zone, centre(b)) < 4 * u);
  const out: Fixture[] = groupRects(own, 0.25 * u)
    .filter((g) => g.items.reduce((n, b) => n + b.area, 0) >= 1)
    .map((g) => ({ x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1, name: nameOf(g), doubt: '' }));

  const { blocks: rest, grid } = findBlocks(s, metresPerUnit, (i) => roles[s.layer[i]] === 'gondole' || roles[s.layer[i]] === 'fond');
  const large = outermost(rest.filter((r) => near(r) && r.area >= 2));
  const modules = moduleHits(s, metresPerUnit, large);
  for (const [k, b] of large.entries()) {
    if (out.some((o) => overlap(o, b) > 0.5 * surface(b))) continue;
    const bands = strips(grid, b, metresPerUnit);
    const name = nameOf(b);
    // Une double face en 80 fait 1,60 m : une bande plus étroite que ça est une gondole.
    // Les étiquettes l'épaississent parfois : des éléments de 1,33 m sur presque toute la longueur la trahissent.
    const gondola = (bands.length > 0 && bands.every((w) => w <= 1.75)) || modules[k] * 1.33 > 0.6 * b.length;
    if (gondola || b.area / (surface(b) * metresPerUnit ** 2) < 0.6) continue;
    out.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, name, doubt: DOUBT });
  }
  // Un stand n'est parfois qu'un contour : on prend la forme fermée autour de son nom.
  const notes = annotationColors(s);
  const cell = 0.1 / metresPerUnit;
  const lines = visibleLines(s, new Grid(0, 0, s.width, s.height, cell), (i) => {
    const r = roles[s.layer[i]];
    return r !== 'masque' && r !== 'axe' && !notes.has(s.stroke[i]);
  });
  const closed = enclosed(lines, zone);
  const stands = closed.components().filter((c) => c.cells.length * 0.01 > 3).flatMap((c) => split(closed, c, metresPerUnit));
  for (const l of names) {
    if (depthFrom(zone, l) > 0) continue;
    const box = stands
      .filter((c) => l.x > c.x0 && l.x < c.x1 && l.y > c.y0 && l.y < c.y1)
      .sort((a, b) => surface(a) - surface(b))[0];
    if (!box) continue;
    const area = box.cells.length * 0.01;
    const narrow = Math.min(box.x1 - box.x0, box.y1 - box.y0) * metresPerUnit <= 1.75;
    if (narrow || area > 150 || area < 0.5 * surface(box) * metresPerUnit ** 2 || out.some((o) => overlap(o, box) > 0.4 * Math.min(surface(box), surface(o)))) continue;
    out.push({ x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, name: l.text, doubt: DOUBT });
  }
  return out;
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
  const { blocks } = findBlocks(s, metresPerUnit, (i) => roles[s.layer[i]] === 'mur');
  return blocks
    .filter((b) => b.area >= 0.4 && inside(zone, centre(b)) && depthFrom(zone, centre(b)) < -1 * u)
    .map(({ x0, y0, x1, y1 }) => ({ x0, y0, x1, y1 }));
}
