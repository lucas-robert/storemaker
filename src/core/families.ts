import type { Project } from './project.ts';

/** Univers du magasin, de l'entrée vers le fond, de chaque côté de l'allée centrale. */
export const UNIVERSES = [
  { id: 'textile', label: 'Textile', side: 'droite' },
  { id: 'bazar', label: 'Bazar', side: 'droite' },
  { id: 'dph', label: 'DPH', side: 'droite' },
  { id: 'liquides', label: 'Liquides', side: 'gauche' },
  { id: 'epicerie', label: 'Épicerie', side: 'gauche' },
  { id: 'frais', label: 'Frais', side: 'gauche' },
] as const;

export type Universe = (typeof UNIVERSES)[number]['id'];

export interface Family {
  id: string;
  name: string;
  /** Vide tant qu'il n'est pas choisi. */
  universe: Universe | '';
  /** Éléments de gondole, murales comprises et têtes exclues ; null tant qu'il n'est pas rempli. */
  elements: number | null;
  /** Posée sur palettes au sol, donc en éléments de 80 cm de profondeur. */
  pallet: boolean;
}

export const MAX_FAMILIES = 300;
const MAX_ELEMENTS = 9999;

/** Une teinte par famille, éloignée de celle de ses voisines dans la liste. */
export const familyColor = (rank: number) => `hsl(${Math.round((rank * 137.5 + 205) % 360)} 62% ${rank % 2 ? 68 : 80}%)`;

const nextId = (list: Family[]) => `f${list.reduce((n, f) => Math.max(n, Number(f.id.slice(1)) || 0), 0) + 1}`;

function freeName(list: Family[]): string {
  const taken = new Set(list.map((f) => f.name));
  for (let n = list.length + 1; ; n++) if (!taken.has(`Famille ${n}`)) return `Famille ${n}`;
}

const withFamilies = (p: Project, families: Family[]): Project => ({ ...p, families });

/** Complète la liste avec des familles à remplir, ou retire les dernières. */
export function resizeFamilies(p: Project, count: number): Project {
  const n = Math.min(MAX_FAMILIES, Math.max(0, Math.round(count)));
  if (n === p.families.length) return p;
  const list = p.families.slice(0, n);
  while (list.length < n) list.push({ id: nextId(list), name: freeName(list), universe: '', elements: null, pallet: false });
  return withFamilies(p, list);
}

export const editFamily = (p: Project, id: string, v: Partial<Omit<Family, 'id'>>): Project =>
  withFamilies(p, p.families.map((f) => (f.id === id ? { ...f, ...v, name: v.name?.trim() || f.name } : f)));

export const removeFamily = (p: Project, id: string): Project => withFamilies(p, p.families.filter((f) => f.id !== id));

/** Lit un nombre d'éléments : null si la case est vide, undefined si ce n'est pas un nombre entier. */
export function readCount(text: string): number | null | undefined {
  const s = text.replace(/\s/g, '').replace(/[.,]0+$/, '');
  if (!s) return null;
  return /^\d+$/.test(s) && Number(s) <= MAX_ELEMENTS ? Number(s) : undefined;
}

export interface Needs {
  total: number;
  pallets: number;
  /** Familles dont le nombre d'éléments reste à remplir. */
  empty: number;
  /** Éléments par univers, dans l'ordre du magasin ; les familles sans univers à la fin. */
  byUniverse: { label: string; elements: number }[];
}

export function needs(list: Family[]): Needs {
  const sum = (l: Family[]) => l.reduce((n, f) => n + (f.elements ?? 0), 0);
  const groups = [...UNIVERSES, { id: '', label: 'Sans univers' }].map((u) => ({ label: u.label, list: list.filter((f) => f.universe === u.id) }));
  return {
    total: sum(list),
    pallets: sum(list.filter((f) => f.pallet)),
    empty: list.filter((f) => f.elements === null).length,
    byUniverse: groups.filter((g) => g.list.length).map((g) => ({ label: g.label, elements: sum(g.list) })),
  };
}

/* ---------- CSV ---------- */

export class CsvError extends Error {}

const HEADER = ['Famille', 'Univers', 'Éléments', 'Palettes'];

/** Familles citées dans les règles : des exemples à remplacer, sans nombre inventé. */
const EXAMPLES: [string, Universe, boolean][] = [
  ['Animalerie', 'dph', true],
  ['Hygiène papier', 'dph', true],
  ['Entretien', 'dph', false],
  ['Eau', 'liquides', true],
  ['Lait', 'liquides', true],
  ['Bière', 'liquides', true],
  ['Bébé', 'epicerie', false],
  ['Vrac', 'epicerie', false],
];

export const templateFamilies = (): Family[] =>
  EXAMPLES.map(([name, universe, pallet], i) => ({ id: `f${i + 1}`, name, universe, elements: null, pallet }));

/** Le point-virgule et la marque d'encodage sont ce qu'attend un Excel français. */
export function toCsv(list: Family[]): string {
  const cell = (s: string) => (/[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = list.map((f) => [f.name, UNIVERSES.find((u) => u.id === f.universe)?.label ?? '', String(f.elements ?? ''), f.pallet ? 'oui' : 'non']);
  return `\uFEFF${[HEADER, ...lines].map((l) => l.map(cell).join(';')).join('\r\n')}\r\n`;
}

/** Excel enregistre selon le cas en UTF-8 ou dans l'ancien encodage de Windows. */
export function decodeCsv(data: Uint8Array): string {
  if (data[0] === 0x50 && data[1] === 0x4b) throw new CsvError('C’est un classeur Excel. Dans Excel, choisis « Enregistrer sous », puis le format CSV.');
  if ((data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0xfe && data[1] === 0xff)) return new TextDecoder(data[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(data);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return new TextDecoder('windows-1252').decode(data);
  }
}

/** Sans accent, majuscule ni ponctuation, pour comparer des titres. */
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

interface Row {
  line: number;
  cells: string[];
}

function rowsOf(text: string): Row[] {
  const body = text.replace(/^\uFEFF/, '').replace(/^sep=(.)\r?\n/i, '\n');
  const bare = body.replace(/"[^"]*"/g, '');
  const sep = bare.includes(';') ? ';' : bare.includes('\t') ? '\t' : ',';
  const out: Row[] = [];
  let cells: string[] = [], cell = '', quoted = false, line = 1, start = 1;
  const endRow = () => {
    cells.push(cell.trim());
    if (cells.some(Boolean)) out.push({ line: start, cells });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\n') line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (body[i + 1] === '"') cell += body[++i];
      else quoted = false;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (c === sep) {
      cells.push(cell.trim());
      cell = '';
    } else if (c === '\n' || (c === '\r' && body[i + 1] !== '\n')) {
      endRow();
      if (c === '\r') line++;
      start = line;
    } else if (c !== '\r') cell += c;
  }
  endRow();
  return out;
}

interface Columns {
  name: number;
  universe: number;
  elements: number;
  pallet: number;
}

function columnsOf(cells: string[]): Columns {
  const titles = cells.map(plain);
  const find = (...tests: ((t: string) => boolean)[]) => {
    for (const ok of tests) {
      const i = titles.findIndex(ok);
      if (i >= 0) return i;
    }
    return -1;
  };
  const has = (word: string) => (t: string) => t.split(' ').some((w) => w === word || w === `${word}s`);
  return {
    name: find((t) => t === 'famille' || t === 'familles', (t) => has('famille')(t) && !/\b(code|nombre|nb|numero)\b/.test(t), has('libelle'), (t) => t === 'nom', (t) => t === 'rayon'),
    universe: find(has('univers'), (t) => t === 'secteur'),
    elements: find((t) => has('element')(t) && !has('tete')(t) && !has('palette')(t), has('quantite'), has('qte'), (t) => t === 'nombre' || t === 'nb'),
    pallet: find(has('palette'), has('profondeur')),
  };
}

function readUniverse(text: string): Universe | '' | undefined {
  const t = plain(text);
  if (!t) return '';
  return UNIVERSES.find((u) => u.id === t || u.id === t.replace(/s$/, '') || u.id === `${t}s`)?.id;
}

function readPallet(text: string): boolean | undefined {
  const t = text.trim().toLowerCase().replace(',', '.').replace(/\s*(cm|m)$/, '');
  if (['', 'non', 'n', 'no', 'faux', 'false', '0', '50', '0.5', '0.50'].includes(t)) return false;
  if (['oui', 'o', 'x', 'yes', 'vrai', 'true', '1', '80', '0.8', '0.80', 'palette', 'palettes'].includes(t)) return true;
  return undefined;
}

/** Lit une liste de familles. Ce qui n'est pas compris reste vide et se signale, rien n'est deviné. */
export function parseCsv(text: string): { families: Family[]; notes: string[] } {
  const rows = rowsOf(text);
  if (!rows.length) throw new CsvError('Ce fichier CSV est vide.');
  // Un titre de tableau peut précéder la ligne des colonnes.
  const top = rows.slice(0, 10).map((r) => columnsOf(r.cells));
  let at = top.findIndex((c) => c.name >= 0 && c.elements >= 0);
  if (at < 0 && top[0].name >= 0) at = 0;
  const cols: Columns = at >= 0 ? top[at] : { name: 0, universe: -1, elements: 1, pallet: -1 };
  const list = rows.slice(at + 1);
  const wide = rows.some((r) => r.cells.length > 1);
  if (at < 0 && wide && !list.some((r) => typeof readCount(r.cells[1] ?? '') === 'number')) {
    throw new CsvError('Colonnes non reconnues. La première ligne doit donner les titres, par exemple : Famille;Univers;Éléments;Palettes.');
  }

  const notes: string[] = [];
  if (cols.elements < 0) notes.push('Aucune colonne « Éléments » : les nombres restent à remplir.');
  const families: Family[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const { line, cells } of list) {
    const get = (i: number) => (i >= 0 ? (cells[i] ?? '') : '');
    const name = get(cols.name);
    const say = (s: string) => notes.push(`Ligne ${line}${name ? ` (${name})` : ''} : ${s}`);
    if (!name) {
      say('pas de nom de famille, ligne ignorée.');
      continue;
    }
    if (/^(sous )?tota(l|ux)( general)?$/.test(plain(name))) {
      say('ligne de total ignorée.');
      continue;
    }
    if (families.length >= MAX_FAMILIES) {
      skipped++;
      continue;
    }
    const elements = readCount(get(cols.elements));
    const universe = readUniverse(get(cols.universe));
    const pallet = readPallet(get(cols.pallet));
    if (elements === undefined) say(`« ${get(cols.elements)} » n’est pas un nombre entier d’éléments, à remplir.`);
    if (universe === undefined) say(`univers « ${get(cols.universe)} » inconnu, à choisir.`);
    if (pallet === undefined) say(`« ${get(cols.pallet)} » non compris pour les palettes, à cocher si besoin.`);
    if (seen.has(plain(name))) say('famille déjà présente plus haut, les deux sont gardées.');
    seen.add(plain(name));
    families.push({ id: nextId(families), name, universe: universe ?? '', elements: elements ?? null, pallet: pallet ?? false });
  }
  if (skipped) notes.push(`${skipped} lignes ignorées : la liste s’arrête à ${MAX_FAMILIES} familles.`);
  if (!families.length) throw new CsvError('Aucune famille trouvée dans ce fichier CSV.');
  return { families, notes };
}
