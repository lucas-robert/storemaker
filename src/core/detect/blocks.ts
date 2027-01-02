import type { Rect } from '../geometry.ts';
import { Grid, invert, type Component } from '../raster.ts';
import { visibleLines } from '../visible.ts';
import { NONE, pathCount, type Scene } from '../scene.ts';

export interface Block extends Component {
  /** Surface réellement couverte, en m². */
  area: number;
  /** Profondeur moyenne (surface divisée par longueur), en mètres. */
  depth: number;
  length: number;
}

/** Plus grande case fermée prise pour l'intérieur d'un meuble, en m². */
const MAX_CELL = 4.5;
/** Un module de meuble froid ou un plateau peut être plus grand, s'il est bien rectangulaire. */
const MAX_PLATE = 14;
const MAX_PLATE_WIDTH = 2.7;

/** Traits visibles du plan sans les couleurs d'annotation, sur une grille de 10 cm limitée au cadre utile. */
export function furnitureLines(s: Scene, metresPerUnit: number, frame: Rect, keep: (path: number) => boolean | number): Grid {
  const notes = annotationColors(s);
  return visibleLines(s, new Grid(Math.max(0, frame.x0), Math.max(0, frame.y0), Math.min(s.width, frame.x1), Math.min(s.height, frame.y1), 0.1 / metresPerUnit), (i) => (notes.has(s.stroke[i]) ? 0 : keep(i)));
}

/**
 * Meubles vus du dessus : un meuble est une forme fermée remplie de petites cases,
 * alors qu'une cote ou un axe n'est qu'un trait. On remplit donc les petites cases
 * fermées, puis on efface tout ce qui n'a que l'épaisseur d'un trait.
 */
export function findBlocks(lines: Grid, metresPerUnit: number, separate = true): { blocks: Block[]; grid: Grid } {
  const solid = lines.blank();
  solid.data.set(lines.data);
  for (const c of invert(lines).components()) {
    const area = c.cells.length * 0.01;
    const w = (c.x1 - c.x0) * metresPerUnit, h = (c.y1 - c.y0) * metresPerUnit;
    if (area < MAX_CELL || (area < MAX_PLATE && Math.min(w, h) < MAX_PLATE_WIDTH && area > 0.95 * w * h)) for (const p of c.cells) solid.data[p] = 1;
  }
  const grid = solid.erode(1).dilate(1);
  const blocks = grid
    .components()
    .filter((c) => c.cells.length * 0.01 >= 0.4)
    .flatMap((c) => (separate ? split(grid, c, metresPerUnit) : [c]))
    .map((c): Block => {
      const area = c.cells.length * 0.01;
      const length = Math.max(c.x1 - c.x0, c.y1 - c.y0) * metresPerUnit;
      return { ...c, area, length, depth: area / length };
    })
    .filter((b) => b.area >= 0.4);
  return { blocks, grid };
}

const spread = (c: number) => {
  const p = [c >> 16, (c >> 8) & 255, c & 255];
  return Math.max(...p) - Math.min(...p);
};

/** Noir ou gris : la couleur des meubles sur un calque partagé avec des cotes. */
export const neutral = (c: number): boolean => c !== NONE && spread(c) < 40;

/** Couleurs vives dans lesquelles les textes sont écrits : les cotes les partagent, pas les meubles. */
export function annotationColors(s: Scene): Set<number> {
  const n = new Map<number, number>();
  for (const t of s.texts) n.set(t.color, (n.get(t.color) ?? 0) + 1);
  return new Set([...n].filter(([c, k]) => spread(c) > 60 && k > 0.1 * s.texts.length).map(([c]) => c));
}

/** Des meubles reliés par un bout de trait forment un seul bloc : on l'amincit jusqu'à les séparer. */
export function split(g: Grid, c: Component, metresPerUnit: number, shrink = 2): Component[] {
  const w = (c.x1 - c.x0) * metresPerUnit, h = (c.y1 - c.y0) * metresPerUnit;
  const full = (c.cells.length * 0.01) / (w * h);
  if (full > 0.75 || shrink > 5) return [c];
  const pad = g.cell * 2;
  const part = new Grid(c.x0 - pad, c.y0 - pad, c.x1 + pad, c.y1 + pad, g.cell);
  for (const p of c.cells) {
    const col = part.col(g.x(p % g.w)), row = part.row(g.y((p / g.w) | 0));
    part.data[row * part.w + col] = 1;
  }
  const thin = part.erode(shrink).components();
  if (thin.length < 2) return split(g, c, metresPerUnit, shrink + 1);
  return thin.flatMap((k) => {
    const one = part.blank();
    for (const p of k.cells) one.data[p] = 1;
    const back = one.dilate(shrink);
    const cells: number[] = [];
    for (let p = 0; p < back.data.length; p++) {
      if (!back.data[p] || !part.data[p]) continue;
      const col = g.col(part.x(p % part.w)), row = g.row(part.y((p / part.w) | 0));
      if (col >= 0 && row >= 0 && col < g.w && row < g.h) cells.push(row * g.w + col);
    }
    return split(g, { cells, x0: k.x0 - shrink * g.cell, y0: k.y0 - shrink * g.cell, x1: k.x1 + shrink * g.cell, y1: k.y1 + shrink * g.cell }, metresPerUnit, shrink + 1);
  });
}

/**
 * Épaisseurs des bandes pleines d'un meuble, mesurées en travers de sa longueur.
 * Ce qui dépasse par endroits (pieds, étiquettes, portes ouvertes) n'y compte pas.
 */
export function strips(g: Grid, b: Component, metresPerUnit: number): number[] {
  const across = b.x1 - b.x0 < b.y1 - b.y0;
  const n = Math.ceil((across ? b.x1 - b.x0 : b.y1 - b.y0) / g.cell) + 1;
  const len = (across ? b.y1 - b.y0 : b.x1 - b.x0) / g.cell;
  const start = across ? g.col(b.x0 + g.cell / 2) : g.row(b.y0 + g.cell / 2);
  const cover = new Float64Array(n);
  for (const p of b.cells) {
    const k = (across ? p % g.w : (p / g.w) | 0) - start;
    if (k >= 0 && k < n) cover[k]++;
  }
  const out: number[] = [];
  let run = 0;
  for (let k = 0; k <= n; k++) {
    if (k < n && cover[k] >= 0.55 * len) run++;
    else {
      if (run > 1) out.push(run * g.cell * metresPerUnit);
      run = 0;
    }
  }
  return out;
}

/** Nombre de traits de 1,33 m, la largeur d'un élément de gondole, dans la longueur de chaque meuble. */
export function moduleHits(s: Scene, metresPerUnit: number, blocks: Block[]): number[] {
  const hits = blocks.map(() => new Set<string>());
  const pad = 0.15 / metresPerUnit;
  for (let i = 0; i < pathCount(s); i++) {
    const w = (s.bbox[4 * i + 2] - s.bbox[4 * i]) * metresPerUnit, h = (s.bbox[4 * i + 3] - s.bbox[4 * i + 1]) * metresPerUnit;
    if (Math.abs(Math.max(w, h) - 1.33) > 0.02 || s.stroke[i] === NONE) continue;
    const x = (s.bbox[4 * i] + s.bbox[4 * i + 2]) / 2, y = (s.bbox[4 * i + 1] + s.bbox[4 * i + 3]) / 2;
    blocks.forEach((b, k) => {
      if (x < b.x0 - pad || x > b.x1 + pad || y < b.y0 - pad || y > b.y1 + pad) return;
      const along = b.x1 - b.x0 > b.y1 - b.y0;
      // Un même trait est souvent redessiné : on compte les emplacements, pas les traits.
      if (along ? w > h : h > w) hits[k].add(String(Math.round(((along ? x : y) * metresPerUnit) / 0.3)));
    });
  }
  return hits.map((h) => h.size);
}
