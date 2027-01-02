import { findColumns } from './detect/columns.ts';
import { findEntry } from './detect/entry.ts';
import { findExits } from './detect/exits.ts';
import { findFixtures, innerWalls } from './detect/fixtures.ts';
import { findOutline } from './detect/outline.ts';
import { labels, salesArea, writtenScale } from './detect/texts.ts';
import { dist, type Pt } from './geometry.ts';
import { mergeItems, outlineNote, type Item, type Project } from './project.ts';
import { Grid } from './raster.ts';
import { guessRoles } from './roles.ts';
import type { Scene } from './scene.ts';
import { visibleLines } from './visible.ts';

/** Taille réelle d'une unité de page d'un PDF (1/72 de pouce), en mètres. */
const POINT = 0.0254 / 72;

/** Premier passage : échelle, calques, puis tout ce qui se reconnaît. */
export function openPlan(scene: Scene, name: string, unit = POINT): Project {
  const list = labels(scene);
  const n = writtenScale(list);
  const scale = (n ?? 500) * unit;
  const stated = salesArea(list, scene.width);
  const project: Project = {
    name,
    scale,
    scaleNote: n ? `1/${n} lu sur le plan, à contrôler sur une cote connue` : 'Échelle introuvable sur le plan, à régler sur une cote connue',
    scaleOk: false,
    roles: guessRoles(scene, scale),
    outline: [],
    outlineNote: '',
    outlineOk: false,
    statedArea: stated?.m2 ?? null,
    items: [],
    removed: [],
    zones: [],
    walls: null,
    families: [],
    spread: false,
  };
  return readPlan(scene, project, true);
}

/**
 * Relit le plan avec l'échelle et les rôles de calques du projet.
 * Le contour validé et les éléments déjà tranchés sont conservés.
 */
export function readPlan(scene: Scene, p: Project, freshOutline = false): Project {
  const list = labels(scene);
  let outline: Pt[] = p.outline;
  if (freshOutline || outline.length < 3) {
    const seed = salesArea(list, scene.width) ?? { x: scene.width / 2, y: scene.height / 2 };
    const barrier = visibleLines(scene, new Grid(0, 0, scene.width, scene.height, 0.2 / p.scale), (i) =>
      ['mur', 'fixe', 'fond'].includes(p.roles[scene.layer[i]]),
    );
    outline = findOutline(barrier, seed, p.scale, p.statedArea)?.polygon ?? [];
  }
  const next: Project = { ...p, outline, outlineOk: p.outlineOk && outline === p.outline, outlineNote: outlineNote(outline, p.scale, p.statedArea) };
  if (outline.length < 3) return next;

  const box = (r: { x0: number; y0: number; x1: number; y1: number }) => ({ x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 });
  const read: Omit<Item, 'id' | 'touched'>[] = [];
  const { columns } = findColumns(scene, p.roles, p.scale, outline, dominantAngle(outline));
  for (const c of columns) {
    read.push({
      ...box(c),
      kind: 'poteau',
      name: '',
      up: null,
      doubt: c.state === 'suppose' ? 'Poteau supposé au croisement de deux files, rien n’est dessiné' : c.state === 'hors-file' ? 'Poteau dessiné, mais hors de toute file' : '',
    });
  }
  const half = 0.45 / p.scale;
  const exits = findExits(list, p.roles, p.scale, outline);
  for (const e of exits) {
    read.push({ x0: e.x - half, y0: e.y - half, x1: e.x + half, y1: e.y + half, kind: 'issue', name: e.name, up: e.up, doubt: e.doubt });
  }
  // Une entrée placée ou validée à la main vaut mieux qu'une nouvelle supposition.
  const entry = p.items.some((i) => i.kind === 'entree' && i.touched) ? null : findEntry(list, p.scale, outline, exits);
  if (entry) read.push({ x0: entry.x - half, y0: entry.y - half, x1: entry.x + half, y1: entry.y + half, kind: 'entree', name: '', up: null, doubt: entry.doubt });
  const posts = columns.map((c) => ({ x: (c.x0 + c.x1) / 2, y: (c.y0 + c.y1) / 2 }));
  for (const w of innerWalls(scene, p.roles, p.scale, outline)) {
    // L'habillage d'un poteau n'est pas un mur.
    if (posts.some((q) => dist(q, { x: (w.x0 + w.x1) / 2, y: (w.y0 + w.y1) / 2 }) < 1 / p.scale)) continue;
    read.push({ ...w, kind: 'mur', name: '', up: null, doubt: 'Mur ou cloison au milieu de la surface de vente ?' });
  }
  for (const f of findFixtures(scene, p.roles, p.scale, outline, list)) {
    read.push({ ...box(f), kind: 'fixe', name: f.name, up: null, doubt: f.doubt });
  }
  return { ...next, items: mergeItems(next, read) };
}

/** Orientation du bâtiment : direction qui porte le plus de longueur de contour, modulo un quart de tour. */
export function dominantAngle(p: Pt[]): number {
  const bins = new Float64Array(180);
  const q = Math.PI / 2;
  const each = (fn: (a: number, len: number) => void) => {
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const a = Math.atan2(p[i].y - p[j].y, p[i].x - p[j].x);
      fn(((a % q) + q) % q, dist(p[i], p[j]));
    }
  };
  each((a, len) => (bins[Math.round((a / q) * 180) % 180] += len));
  let best = 0;
  for (let i = 1; i < 180; i++) if (bins[i] > bins[best]) best = i;
  const target = (best / 180) * q;
  let sum = 0, weight = 0;
  each((a, len) => {
    const d = ((a - target + q / 2 + q) % q) - q / 2;
    if (Math.abs(d) < 0.03) {
      sum += d * len;
      weight += len;
    }
  });
  const angle = target + (weight ? sum / weight : 0);
  const signed = angle > q / 2 ? angle - q : angle;
  return Math.abs(signed) < 0.01 ? 0 : signed;
}
