import { centre, polygonArea, type Pt, type Rect } from './geometry.ts';
import type { Family } from './families.ts';
import type { Walls } from './layout/walls.ts';
import type { Zone } from './layout/zones.ts';
import type { Role } from './roles.ts';

export type Kind = 'poteau' | 'issue' | 'entree' | 'fixe' | 'mur';

/** Un élément reconnu sur le plan, ou ajouté à la main. Coordonnées en unités de page. */
export interface Item extends Rect {
  id: string;
  kind: Kind;
  name: string;
  /** Unités de passage, pour une issue. */
  up: number | null;
  /** Ce qu'il faut vérifier ; vide une fois sûr ou validé. */
  doubt: string;
  /** Vrai dès que l'utilisateur l'a créé, corrigé ou confirmé : une nouvelle lecture ne l'efface pas. */
  touched: boolean;
}

export interface Project {
  name: string;
  /** Mètres par unité de page. */
  scale: number;
  /** D'où vient l'échelle, en clair. */
  scaleNote: string;
  scaleOk: boolean;
  roles: Role[];
  outline: Pt[];
  outlineNote: string;
  outlineOk: boolean;
  /** Surface de vente écrite sur le plan, en m². */
  statedArea: number | null;
  items: Item[];
  /** Éléments reconnus que l'utilisateur a retirés : une nouvelle lecture ne les ramène pas. */
  removed: Rect[];
  /** Zones à remplir de gondoles. */
  zones: Zone[];
  /** Gondoles murales ; null tant que la question n'a pas été posée. */
  walls: Walls | null;
  /** Familles à implanter et leur nombre d'éléments. */
  families: Family[];
  /** Vrai une fois les familles réparties sur les gondoles. */
  spread: boolean;
}

export interface Doubt {
  /** Identifiant d'élément, ou « echelle » / « contour ». */
  id: string;
  kind: Kind | 'echelle' | 'contour';
  text: string;
}

export const KIND_LABEL: Record<Doubt['kind'], string> = {
  echelle: 'Échelle',
  contour: 'Contour',
  poteau: 'Poteaux',
  issue: 'Issues',
  entree: 'Entrée',
  fixe: 'Mobilier fixe',
  mur: 'Murs',
};

/** Tout ce que l'utilisateur doit trancher avant d'implanter. */
export function doubts(p: Project): Doubt[] {
  const out: Doubt[] = [];
  if (!p.scaleOk) out.push({ id: 'echelle', kind: 'echelle', text: p.scaleNote });
  if (!p.outlineOk) out.push({ id: 'contour', kind: 'contour', text: p.outlineNote });
  const order: Kind[] = ['poteau', 'issue', 'entree', 'mur', 'fixe'];
  for (const k of order) for (const i of p.items) if (i.kind === k && i.doubt) out.push({ id: i.id, kind: k, text: i.name ? `${i.name} : ${lower(i.doubt)}` : i.doubt });
  return out;
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** L'implantation reste fermée tant qu'il reste un seul point à vérifier. */
export const isValidated = (p: Project): boolean => p.outline.length >= 3 && doubts(p).length === 0;

export const area = (p: Project): number => polygonArea(p.outline) * p.scale * p.scale;

const edit = (p: Project, id: string, fn: (i: Item) => Item): Project => ({
  ...p,
  items: p.items.map((i) => (i.id === id ? { ...fn(i), touched: true } : i)),
});

export function confirm(p: Project, id: string): Project {
  if (id === 'echelle') return { ...p, scaleOk: true };
  if (id === 'contour') return p.outline.length >= 3 ? { ...p, outlineOk: true } : p;
  return edit(p, id, (i) => ({ ...i, doubt: '' }));
}

export function remove(p: Project, id: string): Project {
  const item = p.items.find((i) => i.id === id);
  if (!item) return p;
  return {
    ...p,
    items: p.items.filter((i) => i !== item),
    removed: [...p.removed, { x0: item.x0, y0: item.y0, x1: item.x1, y1: item.y1 }],
  };
}

/** Corriger la position d'un élément vaut confirmation. */
export const place = (p: Project, id: string, r: Rect): Project =>
  edit(p, id, (i) => ({ ...i, x0: Math.min(r.x0, r.x1), y0: Math.min(r.y0, r.y1), x1: Math.max(r.x0, r.x1), y1: Math.max(r.y0, r.y1), doubt: '' }));

export const describe = (p: Project, id: string, v: { name?: string; up?: number | null }): Project =>
  edit(p, id, (i) => ({ ...i, ...v }));

export function add(p: Project, item: Omit<Item, 'id' | 'touched' | 'doubt'>): { project: Project; id: string } {
  const id = nextId(p.items);
  return { id, project: { ...p, items: [...p.items, { ...item, id, doubt: '', touched: true }] } };
}

export const setOutline = (p: Project, outline: Pt[]): Project => ({ ...p, outline, outlineOk: false, outlineNote: outlineNote(outline, p.scale, p.statedArea) });

/** Change l'échelle sans toucher au dessin. Les éléments suivent, puisqu'ils sont en unités de page. */
export const setScale = (p: Project, scale: number, note: string, ok: boolean): Project => ({
  ...p,
  scale,
  scaleNote: note,
  scaleOk: ok,
  outlineNote: outlineNote(p.outline, scale, p.statedArea),
});

const m2 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });

export function outlineNote(outline: Pt[], scale: number, stated: number | null): string {
  if (outline.length < 3) return 'Contour de la surface de vente à dessiner';
  const a = polygonArea(outline) * scale * scale;
  return stated
    ? `${m2.format(a)} m² mesurés, ${m2.format(stated)} m² écrits sur le plan`
    : `${m2.format(a)} m² mesurés, à vérifier`;
}

export function nextId(items: Item[]): string {
  return `e${items.reduce((n, i) => Math.max(n, Number(i.id.slice(1)) || 0), 0) + 1}`;
}

/** Ajoute une nouvelle lecture du plan sans perdre ce que l'utilisateur a déjà tranché. */
export function mergeItems(p: Project, read: Omit<Item, 'id' | 'touched'>[]): Item[] {
  const kept = p.items.filter((i) => i.touched);
  const out = [...kept];
  const reach = 0.6 / p.scale;
  const same = (a: Rect, b: Rect) => {
    const ca = centre(a), cb = centre(b);
    return Math.abs(ca.x - cb.x) < reach && Math.abs(ca.y - cb.y) < reach;
  };
  for (const r of read) {
    if (p.removed.some((x) => same(x, r)) || kept.some((k) => k.kind === r.kind && same(k, r))) continue;
    out.push({ ...r, id: nextId(out), touched: false });
  }
  return out;
}
