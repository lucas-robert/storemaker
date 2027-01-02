import { dist, type Pt, type Rect } from '../core/geometry.ts';
import {
  add, area, confirm, describe, doubts, isValidated, KIND_LABEL, place, remove, setOutline, setScale,
  type Doubt, type Item, type Kind, type Project,
} from '../core/project.ts';
import {
  decodeCsv, editFamily, familyColor, MAX_FAMILIES, needs, parseCsv, readCount, removeFamily, resizeFamilies, templateFamilies, toCsv, UNIVERSES,
  type Family, type Universe,
} from '../core/families.ts';
import { exitWidth } from '../core/detect/exits.ts';
import { RULES, type Side } from '../core/layout/layout.ts';
import { editZone, faceKey, headsByZone, newZone, plantAll, removeZone, tally, type Direction, type Tally, type Zone, type ZoneKind } from '../core/layout/zones.ts';
import { proposeAisle } from '../core/layout/central.ts';
import { spread, type Spread } from '../core/layout/spread.ts';
import { findDeadEnds } from '../core/layout/deadends.ts';
import { plantWalls, type Keep, type WallPiece } from '../core/layout/walls.ts';
import { ROLES, SHOWN, type Role } from '../core/roles.ts';
import type { Layer } from '../core/scene.ts';
import { Engine } from './engine.ts';
import { el } from './dom.ts';
import type { Opened } from './messages.ts';
import { PlanView, type Planting, type ShownZone, type Tool } from './view.ts';

type Step = 'echelle' | 'calques' | 'verifier' | 'implanter' | 'familles';

const STEPS: { id: Step; label: string }[] = [
  { id: 'echelle', label: '1. Échelle' },
  { id: 'calques', label: '2. Calques' },
  { id: 'verifier', label: '3. Vérifier' },
  { id: 'implanter', label: '4. Implanter' },
  { id: 'familles', label: '5. Familles' },
];

const fr = (v: number, d = 2) => v.toFixed(d).replace('.', ',');
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));

const root = document.getElementById('app')!;
let project: Project | null = null;
let layers: Layer[] = [];
/** Calques allumés à l'écran. */
let shown: boolean[] = [];
let step: Step = 'echelle';
let tool: Tool = 'choisir';
let selected: string | null = null;
let past: Project[] = [];
let busy = '';
let error = '';
let measured: number | null = null;
let filter = '';
let dirty = false;
let rolesChanged = false;
/** Ce que le dernier import CSV a laissé à vérifier. */
let csvNotes: string[] = [];
let csvDone = '';

const engine = new Engine((text) => {
  busy = text;
  render();
});

const view = new PlanView({
  draw: (v, width, height) => engine.ask<ImageBitmap | null>({ type: 'draw', view: v, width, height, shown }),
  snap: (at, reach) => engine.ask<Pt | null>({ type: 'snap', at, reach }),
  select(id) {
    // Un clic sur les couleurs ne doit pas faire quitter la répartition.
    if (step === 'familles' && planted(project!)) return;
    selected = id;
    if (id === 'contour' || project?.items.some((i) => i.id === id)) step = 'verifier';
    render();
  },
  place: (id, r) => change(project!.zones.some((z) => z.id === id) ? editZone(project!, id, r) : place(project!, id, r)),
  create(kind, r) {
    if (kind === 'zone' || kind === 'allee' || kind === 'principale') return void createZone(ordered(r), kind === 'zone' ? 'gondoles' : kind);
    const made = add(project!, { ...r, ...ordered(r), kind, name: '', up: kind === 'issue' ? 2 : null });
    selected = made.id;
    tool = 'choisir';
    change(made.project);
  },
  outline(p) {
    tool = 'choisir';
    selected = 'contour';
    change(setOutline(project!, p));
  },
  measured(a, b) {
    measured = dist(a, b);
    render();
    document.getElementById('cote')?.focus();
  },
  traced: () => render(),
});

const ordered = (r: Rect): Rect => ({ x0: Math.min(r.x0, r.x1), y0: Math.min(r.y0, r.y1), x1: Math.max(r.x0, r.x1), y1: Math.max(r.y0, r.y1) });

/** Les rangées prennent d'office le sens de celles du plan d'origine. */
async function createZone(r: Rect, kind: ZoneKind) {
  tool = 'choisir';
  try {
    const direction = await engine.ask<Direction>({ type: 'direction', roles: project!.roles, rect: r });
    const made = newZone(project!, r, direction, kind);
    selected = made.id;
    change(made.project);
    // Le nom est prêt à être remplacé, sans clic de plus.
    (document.getElementById('nom-zone') as HTMLInputElement | null)?.select();
  } catch (e) {
    error = (e as Error).message;
    render();
  }
}

let shownFor: Project | null = null;
let shownNow: Planting = { zones: [], walls: [], deadEnds: new Map(), draft: false };
/** Portes et RIA lus sur le plan, le temps que l'utilisateur réponde pour les murs. */
let keeps: Keep[] = [];

/** Tout ce qui est implanté, recalculé seulement quand le projet change. */
function planting(p: Project): Planting {
  // Remplir la liste des familles ne déplace aucune gondole.
  const same = shownFor && (Object.keys(p) as (keyof Project)[]).every((k) => k === 'families' || k === 'spread' || p[k] === shownFor![k]);
  if (!same) {
    const done = plantAll(p);
    const walls = plantWalls(p, p.walls ?? { on: true, keep: keeps, skip: [] });
    shownNow = {
      zones: p.zones.flatMap((zone) => (done.has(zone.id) ? [{ zone, planted: done.get(zone.id)! }] : [])),
      walls,
      deadEnds: findDeadEnds(p, done, walls),
      draft: !p.walls,
    };
    shownFor = p;
  }
  return shownNow;
}

let spreadFor: Project | null = null;
let spreadNow: Spread | null = null;

/** La répartition suit la liste et le plan ; rien tant qu'elle n'a pas été demandée. */
function spreadOf(p: Project): Spread | null {
  if (spreadFor !== p) {
    const now = p.spread && p.families.length && planted(p) ? planting(p) : null;
    spreadNow = now && spread(p, new Map(now.zones.map((z) => [z.zone.id, z.planted])), now.walls);
    spreadFor = p;
  }
  return spreadNow;
}

/** Ce que le plan montre à l'étape en cours. */
function shownPlanting(p: Project): Planting | null {
  if (step === 'implanter') return planting(p);
  if (step !== 'familles' || !planted(p)) return null;
  const on = spreadOf(p);
  return on ? { ...planting(p), spread: { list: p.families, on } } : planting(p);
}

async function enterPlanting() {
  tool = 'choisir';
  selected = null;
  if (!project!.walls) {
    keeps = await engine.ask<Keep[]>({ type: 'keeps' });
    shownFor = null;
  }
  step = 'implanter';
  render();
  await loadMagnets();
}

/** L'aimant ne connaît que le mobilier affiché : on ne s'accroche pas à un trait invisible. */
async function loadMagnets() {
  const p = project!;
  view.magnets(await engine.ask({ type: 'corners', roles: p.roles, shown, scale: p.scale, rect: bounds(p.outline) }));
}

const answerWalls = (on: boolean) => {
  selected = null;
  change({ ...project!, walls: project!.walls ? { ...project!.walls, on } : { on, keep: keeps, skip: [] } });
};

function dropWalls(list: WallPiece[]) {
  selected = null;
  const w = project!.walls!;
  change({ ...project!, walls: { ...w, skip: [...w.skip, ...list.map((r) => ({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 }))] } });
}

/** Remplace le projet en gardant de quoi annuler. */
function change(next: Project) {
  if (!project || next === project) return render();
  past = [...past.slice(-99), project];
  project = next;
  dirty = true;
  render();
}

function undo() {
  const last = past.pop();
  if (!last) return;
  project = last;
  csvNotes = [];
  csvDone = '';
  if (![...last.items, ...last.zones].some((i) => i.id === selected)) selected = null;
  if (step === 'implanter' && !isValidated(last)) step = 'verifier';
  render();
}

function choose(id: string) {
  selected = id;
  tool = 'choisir';
  const item = project!.items.find((i) => i.id === id);
  if (item) {
    view.focus(item, 14 / project!.scale);
    // Pour trancher, il faut voir ce que l'architecte avait dessiné autour.
    if (item.doubt && !original()) light(() => true);
  }
  else if (id === 'contour' && project!.outline.length) view.fit(bounds(project!.outline));
  else if (id === 'echelle') step = 'echelle';
  render();
}

const bounds = (p: Pt[]): Rect => ({
  x0: Math.min(...p.map((q) => q.x)),
  y0: Math.min(...p.map((q) => q.y)),
  x1: Math.max(...p.map((q) => q.x)),
  y1: Math.max(...p.map((q) => q.y)),
});

/** Tranche un point puis passe au suivant du même genre. */
function settle(id: string, fn: (p: Project, id: string) => Project) {
  const before = doubts(project!);
  const at = before.findIndex((d) => d.id === id);
  const next = fn(project!, id);
  const left = doubts(next);
  const target = at >= 0 ? left[Math.min(at, left.length - 1)] : undefined;
  selected = null;
  change(next);
  if (target && target.id !== 'echelle') choose(target.id);
}

async function open(file: File) {
  if (dirty && !window.confirm('Le plan ouvert a des modifications non exportées. Ouvrir un autre plan quand même ?')) return;
  busy = 'Ouverture du fichier';
  error = '';
  render();
  try {
    const data = await file.arrayBuffer();
    const opened = await engine.ask<Opened>({ type: 'open', name: file.name, data }, [data]);
    project = opened.project;
    layers = opened.layers;
    past = [];
    dirty = false;
    rolesChanged = false;
    csvNotes = [];
    csvDone = '';
    selected = null;
    measured = null;
    tool = 'choisir';
    step = project.scaleOk ? 'verifier' : 'echelle';
    clean();
    busy = '';
    if (opened.pages > 1) error = `Ce PDF a ${opened.pages} pages : seule la première est lue.`;
    render();
    view.open(opened.width, opened.height);
    view.fit(project.outline.length ? bounds(project.outline) : undefined);
    await view.refresh();
  } catch (e) {
    error = (e as Error).message;
  } finally {
    busy = '';
    render();
  }
}

/** N'allume que ce qui reste sur le plan nettoyé. */
function clean() {
  shown = layers.map((_, i) => SHOWN.has(project!.roles[i]));
}

async function reread(freshOutline: boolean) {
  busy = 'Nouvelle lecture du plan';
  render();
  try {
    const next = await engine.ask<Project>({ type: 'read', project: project!, freshOutline });
    rolesChanged = false;
    busy = '';
    change(next);
  } catch (e) {
    error = (e as Error).message;
  } finally {
    busy = '';
    render();
  }
}

const fileName = () => project!.name.replace(/[\\/:*?"<>|]/g, '-') || 'plan';

function download(content: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(content);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

async function exportPlan() {
  busy = 'Export du plan nettoyé';
  render();
  try {
    const bytes = await engine.ask<Uint8Array<ArrayBuffer>>({ type: 'save', project: project! });
    download(new Blob([bytes], { type: 'application/octet-stream' }), `${fileName()}.storemaker`);
    dirty = false;
  } catch (e) {
    error = (e as Error).message;
  } finally {
    busy = '';
    render();
  }
}

/** Gardé dans la page : détaché, le navigateur peut le jeter avant d'avoir ouvert la fenêtre de choix. */
function chooser(accept: string, use: (file: File) => Promise<void>) {
  const input = el('input', { type: 'file', accept, hidden: true });
  input.onchange = () => {
    const file = input.files?.[0];
    // Vidé pour pouvoir rouvrir deux fois de suite le même fichier.
    input.value = '';
    if (file) void use(file);
  };
  document.body.append(input);
  return () => input.click();
}

const pick = chooser('.pdf,.storemaker', open);
const pickCsv = chooser('.csv,.txt,text/csv', importFamilies);

async function importFamilies(file: File) {
  error = '';
  csvNotes = [];
  csvDone = '';
  try {
    const { families, notes } = parseCsv(decodeCsv(new Uint8Array(await file.arrayBuffer())));
    const before = project!.families.length;
    csvNotes = notes;
    csvDone = `${count(families.length, 'famille lue', 'familles lues')} dans ${file.name}.${before ? ' La liste d’avant est remplacée : « Annuler » la ramène.' : ''}`;
    step = 'familles';
    tool = 'choisir';
    selected = null;
    change({ ...project!, families });
  } catch (e) {
    error = (e as Error).message;
    render();
  }
}

/* ---------- Écrans ---------- */

function render() {
  const keep = document.activeElement?.id;
  const caret = (document.activeElement as HTMLInputElement | null)?.selectionStart;
  const scroll = root.querySelector('aside')?.scrollTop ?? 0;
  if (!project) root.replaceChildren(welcome());
  else {
    root.replaceChildren(header(project), el('main', { className: step === 'familles' ? 'wide' : '' }, panel(project), plan()));
    view.show(project, selected, tool, shownPlanting(project));
    root.querySelector('aside')!.scrollTop = scroll;
  }
  if (keep) {
    const again = document.getElementById(keep) as HTMLInputElement | null;
    again?.focus();
    if (again?.type === 'text' && caret != null) again.setSelectionRange(caret, caret);
  }
}

function welcome() {
  const box = el(
    'div',
    { className: 'welcome' },
    el(
      'div',
      { className: 'drop' },
      el('h2', {}, 'Storemaker'),
      ...(busy
        ? [el('p', { role: 'status' }, `${busy}…`), el('div', { className: 'busy' }), el('p', { className: 'soft' }, 'Un grand plan demande une vingtaine de secondes.')]
        : [
            el('p', {}, 'Dépose ici le plan du magasin en PDF, ou un plan nettoyé (.storemaker).'),
            el('button', { className: 'main', onclick: pick }, 'Choisir un fichier'),
            el('p', { className: 'soft' }, 'Le plan reste sur cet ordinateur, rien n’est envoyé.'),
          ]),
    ),
    error ? el('p', { className: 'error', role: 'alert' }, error) : null,
  );
  return box;
}

function header(p: Project) {
  const ready = isValidated(p);
  return el(
    'header',
    {},
    el('h1', {}, 'Storemaker'),
    el(
      'nav',
      { ariaLabel: 'Étapes' },
      ...STEPS.map((s) =>
        el(
          'button',
          {
            ariaCurrent: step === s.id ? 'step' : 'false',
            disabled: s.id === 'implanter' && !ready,
            title: s.id === 'implanter' && !ready ? 'Le plan doit d’abord être validé' : '',
            onclick: () => {
              if (s.id === 'implanter') return enterPlanting();
              step = s.id;
              tool = 'choisir';
              selected = null;
              render();
            },
          },
          s.id === 'implanter' && !ready ? `${s.label} (verrouillé)` : s.label,
        ),
      ),
    ),
    el(
      'div',
      { className: 'file' },
      el('span', { className: 'name', title: p.name, role: 'status' }, busy ? `${busy}…` : p.name),
      el('button', { id: 'annuler', onclick: undo, disabled: !past.length || !!busy, title: 'Ctrl + Z' }, 'Annuler'),
      el('button', { onclick: pick, disabled: !!busy }, 'Ouvrir'),
      el('button', { onclick: () => void exportPlan(), disabled: !!busy }, 'Exporter le plan'),
    ),
  );
}

function panel(p: Project) {
  const body = step === 'echelle' ? scalePanel(p) : step === 'calques' ? layersPanel(p) : step === 'verifier' ? checkPanel(p) : step === 'familles' ? familiesPanel(p) : plantPanel(p);
  return el('aside', { ariaLabel: 'Réglages' }, error ? el('p', { className: 'error', role: 'alert' }, error) : null, ...body);
}

function setTool(t: Tool) {
  tool = tool === t ? 'choisir' : t;
  if (tool !== 'choisir') selected = null;
  measured = null;
  view.cancel();
  render();
}

function scalePanel(p: Project) {
  const apply = () => {
    const input = document.getElementById('cote') as HTMLInputElement;
    const real = num(input.value);
    if (!(real > 0) || !measured) {
      input.setCustomValidity('Écris une longueur en mètres, par exemple 11,98');
      input.reportValidity();
      return;
    }
    const scale = real / measured;
    const moved = Math.abs(scale / p.scale - 1) > 0.02;
    measured = null;
    tool = 'choisir';
    view.cancel();
    change(setScale(p, scale, `Réglée sur une cote de ${fr(real)} m`, true));
    // Les seuils de reconnaissance sont en mètres : une autre échelle demande une autre lecture.
    if (moved) void reread(!p.outlineOk);
  };
  return [
    el('h2', {}, 'Régler l’échelle'),
    el('p', { className: p.scaleOk ? 'status done' : 'status todo' }, p.scaleNote),
    el('p', {}, 'Mesure une cote que tu connais, par exemple entre deux poteaux. L’outil s’accroche au bout des traits.'),
    el('button', { onclick: () => setTool('mesurer'), ariaPressed: String(tool === 'mesurer') }, tool === 'mesurer' ? 'Clique sur deux points du plan' : 'Mesurer une cote'),
    measured
      ? el(
          'div',
          { className: 'card' },
          el('p', {}, 'Mesuré sur le plan : ', el('b', {}, `${fr(measured * p.scale)} m`)),
          el('label', { className: 'field' }, 'Longueur réelle (m)', el('input', { type: 'text', id: 'cote', inputMode: 'decimal', size: 8, defaultValue: fr(measured * p.scale), onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') apply(); }, oninput: (e: Event) => (e.target as HTMLInputElement).setCustomValidity('') })),
          el('button', { className: 'main', onclick: apply }, 'Régler sur cette longueur'),
        )
      : null,
    !p.scaleOk ? el('button', { className: 'main', onclick: () => { step = 'calques'; change(confirm(p, 'echelle')); } }, 'L’échelle est bonne') : el('button', { onclick: () => { step = 'calques'; render(); } }, 'Continuer vers les calques'),
  ];
}

const original = () => shown.every(Boolean);

function light(on: (i: number) => boolean) {
  shown = layers.map((_, i) => on(i));
  if (step === 'implanter') void loadMagnets();
  render();
  void view.refresh();
}

function layersPanel(p: Project) {
  const match = (l: Layer) => l.name.toLowerCase().includes(filter.toLowerCase());
  const groups = ROLES.map((r) => ({
    ...r,
    list: layers.map((l, i) => ({ l, i })).filter(({ l, i }) => p.roles[i] === r.id && l.count && match(l)).sort((a, b) => b.l.count - a.l.count),
  })).filter((g) => g.list.length);
  return [
    el('h2', {}, 'Choisir les calques'),
    el('p', {}, 'Décoche ce qui encombre le plan. Si un calque est mal rangé, change son rôle : la reconnaissance s’appuie dessus.'),
    el(
      'div',
      { className: 'row' },
      el('button', { onclick: () => light((i) => SHOWN.has(p.roles[i])) }, 'N’afficher que le plan nettoyé'),
    ),
    rolesChanged ? el('button', { className: 'main', disabled: !!busy, onclick: () => void reread(!p.outlineOk) }, 'Relire le plan avec ces rôles') : null,
    el('input', { type: 'text', id: 'filtre', placeholder: 'Chercher un calque', ariaLabel: 'Chercher un calque', value: filter, oninput: (e: Event) => { filter = (e.target as HTMLInputElement).value; render(); } }),
    ...groups.map((g) =>
      el(
        'div',
        {},
        el(
          'div',
          { className: 'group' },
          el('input', { type: 'checkbox', ariaLabel: `Afficher : ${g.label}`, checked: g.list.every(({ i }) => shown[i]), onchange: (e: Event) => { const v = (e.target as HTMLInputElement).checked; const set = new Set(g.list.map(({ i }) => i)); light((i) => (set.has(i) ? v : shown[i])); } }),
          el('h3', {}, `${g.label} (${g.list.length})`),
        ),
        el(
          'ul',
          { className: 'list' },
          ...g.list.map(({ l, i }) =>
            el(
              'li',
              { className: 'layer' },
              el('label', {}, el('input', { type: 'checkbox', checked: shown[i], onchange: () => light((k) => (k === i ? !shown[k] : shown[k])) }), el('span', { title: `${l.name} (${l.count} tracés)` }, l.name)),
              el(
                'select',
                {
                  ariaLabel: `Rôle du calque ${l.name}`,
                  onchange: (e: Event) => {
                    const role = (e.target as HTMLSelectElement).value as Role;
                    shown = shown.map((v, k) => (k === i ? SHOWN.has(role) : v));
                    rolesChanged = true;
                    change({ ...p, roles: p.roles.map((r, k) => (k === i ? role : r)) });
                    void view.refresh();
                  },
                },
                ...ROLES.map((r) => el('option', { value: r.id, selected: r.id === p.roles[i] }, r.label)),
              ),
            ),
          ),
        ),
      ),
    ),
    el('button', { className: 'main', onclick: () => { step = 'verifier'; render(); } }, 'Continuer vers la vérification'),
  ];
}

const VERBS: Partial<Record<Doubt['kind'], [string, string]>> = {
  poteau: ['Il existe', 'Supprimer'],
  issue: ['Confirmer', 'Supprimer'],
  entree: ['C’est l’entrée', 'Supprimer'],
  mur: ['C’est un mur', 'Supprimer'],
  fixe: ['Reste', 'Ne reste pas'],
};

function checkPanel(p: Project) {
  const all = doubts(p);
  const kinds = [...new Set(all.map((d) => d.kind))];
  const count = (k: Kind) => p.items.filter((i) => i.kind === k).length;
  return [
    el('h2', {}, 'Vérifier le plan'),
    all.length
      ? el('p', { className: 'status todo', role: 'status' }, `${all.length} point${all.length > 1 ? 's' : ''} à vérifier, en rouge sur le plan`)
      : p.outline.length >= 3
        ? el('p', { className: 'status done', role: 'status' }, 'Plan validé, l’implantation est ouverte')
        : null,
    el('p', { className: 'soft' }, `${count('poteau')} poteaux, ${count('issue')} issues, ${count('fixe')} meubles fixes reconnus, ${fr(area(p), 0)} m². Clique sur un élément du plan pour le corriger.`),
    details(p),
    ...kinds.map((k) => {
      const list = all.filter((d) => d.kind === k);
      const verbs = VERBS[k];
      const everyone = (fn: (q: Project, id: string) => Project) => () => {
        selected = null;
        change(list.reduce((q, d) => fn(q, d.id), project!));
      };
      return el(
        'div',
        {},
        el(
          'div',
          { className: 'group' },
          el('h3', {}, `${KIND_LABEL[k]} (${list.length})`),
          ...(verbs && list.length > 1
            ? [el('button', { onclick: everyone(confirm) }, k === 'fixe' ? 'Tous restent' : 'Tout confirmer'), el('button', { onclick: everyone(remove) }, k === 'fixe' ? 'Aucun' : 'Tout supprimer')]
            : []),
        ),
        el(
          'ul',
          { className: 'list' },
          ...list.map((d) =>
            el(
              'li',
              { className: d.id === selected ? 'doubt on' : 'doubt' },
              el('button', { className: 'go', onclick: () => choose(d.id) }, d.text),
              el('button', { className: 'small', onclick: () => settle(d.id, confirm), disabled: d.id === 'contour' && p.outline.length < 3 }, verbs ? verbs[0] : 'C’est bon'),
              verbs ? el('button', { className: 'small', onclick: () => settle(d.id, remove) }, verbs[1]) : null,
            ),
          ),
        ),
      );
    }),
    isValidated(p) ? el('button', { className: 'main', onclick: enterPlanting }, 'Continuer vers l’implantation') : null,
    !all.length ? el('button', { onclick: () => void exportPlan() }, 'Exporter le plan nettoyé') : null,
  ];
}

const SINGULAR: Record<Kind, string> = { poteau: 'Poteau', issue: 'Issue', entree: 'Entrée du magasin', fixe: 'Meuble fixe', mur: 'Mur' };

/** Fiche de l'élément choisi sur le plan. */
function details(p: Project) {
  if (selected === 'contour') {
    return el(
      'div',
      { className: 'card' },
      el('h3', {}, 'Contour de la surface de vente'),
      el('p', {}, p.outlineNote),
      el('p', { className: 'soft' }, 'Glisse un point pour le déplacer. Clique sur un « + », ou double-clique n’importe où sur un bord, pour ajouter un point. Pour en retirer un, clique dessus puis appuie sur Suppr.'),
      el('button', { disabled: !view.trace.chosen || p.outline.length <= 3, onclick: () => view.removePoint() }, 'Retirer ce point'),
      el('div', { className: 'row' }, el('button', { onclick: () => setTool('contour') }, 'Redessiner'), p.outlineOk ? null : el('button', { className: 'main', onclick: () => settle('contour', confirm) }, 'Le contour est bon')),
    );
  }
  const item = p.items.find((i) => i.id === selected);
  if (!item) return null;
  const w = (item.x1 - item.x0) * p.scale, h = (item.y1 - item.y0) * p.scale;
  const text = (id: string, label: string, value: string, set: (v: string, q: Project) => Project) =>
    el('label', { className: 'field' }, label, el('input', { type: 'text', id, size: 14, defaultValue: value, onchange: (e: Event) => {
      const v = (e.target as HTMLInputElement).value;
      // Redessiner tout de suite avalerait le clic qui a fait quitter le champ.
      setTimeout(() => change(set(v, project!)), 150);
    } }));
  const size = (id: string, label: string, value: number, resize: (v: number, i: Item) => Rect) =>
    text(id, label, fr(value), (v, q) => {
      const now = q.items.find((i) => i.id === item.id);
      return now && num(v) > 0 ? place(q, item.id, resize(num(v) / q.scale, now)) : { ...q };
    });
  return el(
    'div',
    { className: 'card' },
    el('h3', {}, SINGULAR[item.kind]),
    item.doubt ? el('p', { className: 'error' }, item.doubt) : null,
    item.kind === 'issue' || item.kind === 'fixe' ? text('nom', item.kind === 'issue' ? 'Numéro' : 'Nom', item.name, (v, q) => describe(q, item.id, { name: v.trim() })) : null,
    item.kind === 'issue'
      ? text('up', 'Unités de passage', String(item.up ?? ''), (v, q) => {
          const n = Math.round(num(v));
          return n > 0 && n < 100 ? describe(q, item.id, { up: n }) : { ...q };
        })
      : null,
    item.kind === 'issue' && item.up ? el('p', { className: 'soft' }, `Soit ${fr(exitWidth(item.up))} m de passage.`) : null,
    item.kind !== 'issue' && item.kind !== 'entree' ? size('largeur', 'Largeur (m)', w, (v, i) => ({ x0: (i.x0 + i.x1 - v) / 2, x1: (i.x0 + i.x1 + v) / 2, y0: i.y0, y1: i.y1 })) : null,
    item.kind !== 'issue' && item.kind !== 'entree' ? size('hauteur', 'Hauteur sur le plan (m)', h, (v, i) => ({ x0: i.x0, x1: i.x1, y0: (i.y0 + i.y1 - v) / 2, y1: (i.y0 + i.y1 + v) / 2 })) : null,
    el('p', { className: 'soft' }, 'Glisse-le sur le plan pour corriger sa position.'),
    el(
      'div',
      { className: 'row' },
      item.doubt ? el('button', { className: 'main', onclick: () => settle(item.id, confirm) }, VERBS[item.kind]![0]) : null,
      el('button', { onclick: () => settle(item.id, remove) }, item.doubt ? VERBS[item.kind]![1] : 'Supprimer'),
    ),
  );
}

const count = (n: number, one: string, more = `${one}s`) => `${n} ${n > 1 ? more : one}`;

function summary(t: Tally) {
  const extra = [
    t.pallets ? `${count(t.pallets, 'élément')} en palettes` : '',
    t.narrow ? `${count(t.narrow, 'élément')} moins ${t.narrow > 1 ? 'larges' : 'large'}` : '',
    t.cut ? `${count(t.cut, 'élément ou tête moins profond', 'éléments ou têtes moins profonds')} devant un poteau` : '',
  ].filter(Boolean);
  return [
    el('p', {}, el('b', {}, `${count(t.elements, 'élément')}, ${count(t.heads, 'tête')}`), `, ${count(t.rows, 'rangée')}`),
    t.dropped ? el('p', { className: 'soft' }, `${count(t.dropped, 'habillage')} de poteau, là où il reste moins de 20 cm.`) : null,
    extra.length ? el('p', { className: 'soft' }, `Dont ${extra.join(', ')}.`) : null,
  ];
}

function dropZone(id: string) {
  selected = null;
  change(removeZone(project!, id));
}

/** Première question de l'implantation : les murs d'abord, les zones ensuite. */
function wallQuestion(walls: WallPiece[]) {
  return [
    el('h2', {}, 'Garnir les murs ?'),
    walls.length
      ? el('p', {}, 'L’outil propose ', el('b', {}, count(walls.length, 'élément')), ' de gondole murale de 50 cm le long du contour, en violet sur le plan, avec 2,40 m de passage devant.')
      : el('p', {}, 'Aucune gondole murale ne tient le long du contour.'),
    el('p', { className: 'soft' }, 'Les issues, les portes et les RIA écrits sur le plan restent dégagés. Vérifie les autres, ainsi que la ligne de caisses : tu pourras retirer un élément ou un pan entier.'),
    walls.length ? el('button', { className: 'main', onclick: () => answerWalls(true) }, 'Oui, garnir les murs') : null,
    el('button', { onclick: () => answerWalls(false) }, 'Non, laisser les murs libres'),
  ];
}

function wallCard(p: Project, walls: WallPiece[]) {
  const at = selected?.startsWith('m') ? walls[Number(selected.slice(1))] : undefined;
  const run = at ? walls.filter((w) => w.run === at.run) : [];
  return el(
    'div',
    { className: 'card' },
    el('label', { className: 'check' }, el('input', { type: 'checkbox', id: 'murs', checked: p.walls!.on, onchange: () => answerWalls(!p.walls!.on) }), el('b', {}, 'Gondoles murales')),
    p.walls!.on ? el('p', {}, `${count(walls.length, 'élément')} le long des murs.`, at ? '' : ' Clique sur l’un d’eux pour le retirer.') : null,
    at
      ? el(
          'div',
          { className: 'row' },
          el('button', { onclick: () => dropWalls([at]) }, 'Retirer cet élément'),
          run.length > 1 ? el('button', { onclick: () => dropWalls(run) }, `Retirer le pan (${run.length})`) : null,
        )
      : null,
    p.walls!.on && p.walls!.skip.length ? el('button', { onclick: () => { selected = null; change({ ...p, walls: { ...p.walls!, skip: [] } }); } }, 'Remettre tous les éléments retirés') : null,
  );
}

function placeCentral(r: Rect) {
  const made = newZone(project!, r, 'vertical', 'allee');
  selected = made.id;
  change(made.project);
}

function plantPanel(p: Project) {
  const { zones, walls, deadEnds, draft } = planting(p);
  if (draft) return wallQuestion(walls);
  const now = zones.find((z) => z.zone.id === selected);
  const shelves = zones.filter((z) => z.zone.kind === 'gondoles');
  const sums = shelves.map((z) => tally(z.planted.layout));
  const total = sums.reduce((a, t) => ({ rows: a.rows + t.rows, elements: a.elements + t.elements, heads: a.heads + t.heads, cut: a.cut + t.cut, dropped: a.dropped + t.dropped, narrow: a.narrow + t.narrow, pallets: a.pallets + t.pallets }), { rows: 0, elements: 0, heads: 0, cut: 0, dropped: 0, narrow: 0, pallets: 0 });
  const hasCentral = p.zones.some((z) => z.kind === 'allee');
  const spot = hasCentral ? null : proposeAisle(p);
  const draw = (id: 'allee' | 'principale', label: string) => el('button', { ariaPressed: String(tool === id), onclick: () => setTool(id) }, tool === id ? 'Dessine-la sur le plan' : `Tracer : ${label.toLowerCase()}`);
  return [
    el('h2', {}, 'Implanter'),
    el('h3', {}, '1. Les allées'),
    el('p', { className: 'soft' }, 'Trace d’abord l’allée centrale et les allées principales qui relient les sorties. Les gondoles les laisseront libres.'),
    hasCentral
      ? null
      : spot
        ? el('button', { className: 'main', onclick: () => placeCentral(spot) }, 'Placer l’allée centrale face à l’entrée')
        : el('p', { className: 'notice' }, p.items.some((i) => i.kind === 'entree') ? 'Aucune allée centrale ne tient face à l’entrée : trace-la à la main.' : 'L’entrée du magasin n’est pas placée. Ajoute-la à l’étape 3 pour que l’outil propose l’allée centrale.'),
    el('div', { className: 'row' }, draw('principale', 'Allée principale'), draw('allee', 'Allée centrale')),
    el('h3', {}, '2. Les zones de gondoles'),
    el('p', { className: 'soft' }, 'Trace un rectangle : il se remplit. Les rangées vont d’un bout à l’autre, arrête-le donc au bord des allées.'),
    el('button', { className: hasCentral ? 'main' : '', ariaPressed: String(tool === 'zone'), onclick: () => setTool('zone') }, tool === 'zone' ? 'Dessine la zone sur le plan' : 'Tracer une zone'),
    now ? zoneCard(now, deadEnds.get(now.zone.id)?.length ?? 0) : null,
    zones.length
      ? el('div', {}, el('h3', {}, 'Zones'), el('ul', { className: 'list' }, ...zones.map(({ zone, planted }) =>
          el('li', {}, el('button', { className: 'pick', ariaPressed: String(zone.id === selected), onclick: () => { selected = zone.id === selected ? null : zone.id; render(); } }, el('span', {}, zone.name), el('span', { className: 'soft' }, deadEnds.has(zone.id) ? 'cul-de-sac' : zone.kind !== 'gondoles' ? 'allée' : count(tally(planted.layout).elements, 'élément')))))))
      : null,
    wallCard(p, walls),
    shelves.length
      ? el('div', { className: 'card' }, el('h3', {}, 'Total'), ...summary(total), el('p', {}, `Têtes de gondole, hors total des familles : ${headsByZone(p, new Map(zones.map((z) => [z.zone.id, z.planted]))).map((h) => `${h.heads} TG ${h.name}`).join(', ')}.`), walls.length ? el('p', {}, `Avec les murs : ${count(total.elements + walls.length, 'élément')}.`) : null)
      : null,
    shelves.length ? legend() : null,
    shelves.length ? el('button', { className: 'main', onclick: () => { step = 'familles'; tool = 'choisir'; selected = null; render(); } }, 'Continuer vers les familles') : null,
    el('button', { onclick: () => void exportPlan() }, 'Exporter le plan et ses zones'),
  ];
}

function legend() {
  const line = (name: string, text: string) => el('li', {}, el('span', { className: `swatch ${name}` }), text);
  return el('ul', { className: 'legend', ariaLabel: 'Légende' }, line('element', 'Élément'), line('tete', 'Tête de gondole'), line('palette', 'Palettes, 80 cm'), line('mural', 'Gondole murale'), line('creux', 'Moins profond, devant un poteau'), line('habillage', 'Habillage de poteau'));
}

function zoneCard({ zone: z, planted: { layout } }: ShownZone, dead: number) {
  const t = tally(layout);
  const set = (v: Partial<Omit<Zone, 'id'>>) => change(editZone(project!, z.id, v));
  const width = (id: string, label: string, value: number, key: 'cross') =>
    el('label', { className: 'field' }, label, el('input', { type: 'text', id, size: 6, inputMode: 'decimal', defaultValue: fr(value / 100), onchange: (e: Event) => {
      const v = num((e.target as HTMLInputElement).value);
      // Redessiner tout de suite avalerait le clic qui a fait quitter le champ.
      setTimeout(() => (v > 0 && v < 20 ? set({ [key]: v * 100 }) : render()), 150);
    } }));
  const aim = () => {
    const shownAs = (v: number) => `${fr(v / 100)} m`;
    const value = el('output', { id: 'allee-valeur' }, shownAs(z.aisle));
    return el('label', { className: 'slider' }, el('span', {}, 'Allées visées entre rangées ', value), el('input', {
      type: 'range', id: 'allee', min: String(RULES.aisle), max: String(RULES.widestTarget), step: '5', defaultValue: String(z.aisle),
      oninput: (e: Event) => { value.textContent = shownAs(Number((e.target as HTMLInputElement).value)); },
      onchange: (e: Event) => set({ aisle: Number((e.target as HTMLInputElement).value) }),
    }));
  };
  const way = (d: Direction, label: string) => el('button', { ariaPressed: String(z.direction === d), onclick: () => z.direction !== d && set({ direction: d, pallets: [] }) }, label);
  const names: [Side, string][] = z.direction === 'vertical' ? [['a', 'gauche'], ['b', 'droite']] : [['a', 'haut'], ['b', 'bas']];
  const range = (list: { from: number; to: number }[]) => {
    const w = list.map((a) => a.to - a.from), lo = fr(Math.min(...w) / 100), hi = fr(Math.max(...w) / 100);
    return lo === hi ? `${lo} m` : `${lo} à ${hi} m`;
  };
  return el(
    'div',
    { className: 'card' },
    el('label', { className: 'field' }, 'Nom', el('input', { type: 'text', id: 'nom-zone', size: 20, maxLength: 60, defaultValue: z.name, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }, onchange: (e: Event) => {
      const name = (e.target as HTMLInputElement).value;
      setTimeout(() => set({ name }), 150);
    } })),
    el('label', { className: 'field' }, 'Type', el('select', { id: 'type-zone', onchange: (e: Event) => set({ kind: (e.target as HTMLSelectElement).value as ZoneKind }) },
      el('option', { value: 'gondoles', selected: z.kind === 'gondoles' }, 'Gondoles'), el('option', { value: 'allee', selected: z.kind === 'allee' }, 'Allée centrale'), el('option', { value: 'principale', selected: z.kind === 'principale' }, 'Allée principale'))),
    el('p', { className: 'soft' }, `${fr((z.x1 - z.x0) * project!.scale, 1)} × ${fr((z.y1 - z.y0) * project!.scale, 1)} m`),
    dead ? el('p', { className: 'notice red', role: 'status' }, `${count(dead, 'allée')} en cul-de-sac, avec un sens interdit sur le plan. Ouvre un passage à l’autre bout.`) : null,
    ...layout.notices.map((n) => el('p', { className: n.level === 'rouge' ? 'notice red' : 'notice', role: 'status' }, n.text)),
    ...(t.elements ? summary(t) : []),
    layout.aisles.length ? el('p', { className: 'soft' }, `Allées entre rangées : ${range(layout.aisles)}.`) : null,
    layout.crossings.length ? el('p', { className: 'soft' }, `${layout.crossings.length > 1 ? 'Allées transversales' : 'Allée transversale'} : ${range(layout.crossings)}.`) : null,
    ...(z.kind !== 'gondoles' ? [el('p', { className: 'soft' }, 'Aucune gondole n’y est posée.')] : [
      el('div', { className: 'row', role: 'group', ariaLabel: 'Sens des rangées' }, 'Rangées', way('horizontal', 'Horizontales'), way('vertical', 'Verticales')),
      aim(),
      width('traverse', 'Allée transversale, mini (m)', z.cross, 'cross'),
      el('p', { className: 'soft' }, 'L’outil choisit le nombre de rangées qui s’approche le plus de la largeur visée. Jamais moins de 1,80 m entre rangées, ni de 2,40 m en travers.'),
      el('label', { className: 'check' }, el('input', { type: 'checkbox', id: 'bords', checked: z.sides, onchange: () => set({ sides: !z.sides }) }), 'La zone comprend une allée de chaque côté'),
      layout.rows.length
        ? el(
            'table',
            { className: 'faces' },
            el('caption', {}, 'Faces en palettes (80 cm)'),
            el('tbody', {}, ...layout.rows.map((_, i) =>
              el('tr', {}, el('th', { scope: 'row' }, `Rangée ${i + 1}`), ...names.map(([side, label]) => {
                const key = faceKey(i, side), on = z.pallets.includes(key);
                return el('td', {}, el('label', { className: 'check' }, el('input', { type: 'checkbox', id: `face-${key}`, checked: on, ariaLabel: `Rangée ${i + 1}, face ${label} en palettes`, onchange: () => set({ pallets: on ? z.pallets.filter((k) => k !== key) : [...z.pallets, key] }) }), label));
              })),
            )),
          )
        : null,
    ]),
    el('button', { onclick: () => dropZone(z.id) }, 'Supprimer la zone'),
  );
}

/** Les gondoles sont posées et visibles : on peut les comparer au besoin des familles. */
const planted = (p: Project) => isValidated(p) && !!p.walls;

/**
 * Enregistre une saisie sans redessiner la liste : on passe d'une case à l'autre au clavier
 * sans perdre ce qu'on est en train d'écrire.
 */
function typeFamily(id: string, v: Partial<Omit<Family, 'id'>>) {
  past = [...past.slice(-99), project!];
  project = editFamily(project!, id, v);
  dirty = true;
  (document.getElementById('annuler') as HTMLButtonElement).disabled = false;
  document.getElementById('bilan')?.replaceWith(familiesSummary(project));
  if (project.spread) view.show(project, selected, tool, shownPlanting(project));
}

function familiesPanel(p: Project) {
  const resize = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const n = readCount(input.value);
    if (n == null || n > MAX_FAMILIES) {
      input.setCustomValidity(`Écris un nombre entre 0 et ${MAX_FAMILIES}`);
      input.reportValidity();
      return;
    }
    // Redessiner tout de suite avalerait le clic qui a fait quitter le champ.
    setTimeout(() => change(resizeFamilies(project!, n)), 150);
  };
  return [
    el('h2', {}, 'Familles'),
    el('p', {}, 'Indique combien de familles tu veux implanter, puis remplis la liste. Ou importe-la depuis un fichier CSV.'),
    el('div', { className: 'card' },
      el('label', { className: 'field' }, 'Nombre de familles', el('input', { type: 'text', id: 'nb-familles', size: 6, inputMode: 'numeric', defaultValue: String(p.families.length), onfocus: selectAll, onkeydown: leaveOnEnter, oninput: clearError, onchange: resize })),
      el('div', { className: 'row' },
        el('button', { className: p.families.length ? '' : 'main', onclick: pickCsv }, 'Importer un CSV'),
        el('button', { onclick: () => download(new Blob([toCsv(templateFamilies())], { type: 'text/csv' }), 'modele-familles.csv') }, 'Télécharger un modèle'),
        p.families.length ? el('button', { onclick: () => download(new Blob([toCsv(project!.families)], { type: 'text/csv' }), `${fileName()}-familles.csv`) }, 'Exporter en CSV') : null,
      ),
    ),
    csvDone ? el('p', { className: 'status done', role: 'status' }, csvDone) : null,
    csvNotes.length ? el('div', { className: 'notice' }, el('b', {}, 'À vérifier dans cet import'), el('ul', {}, ...csvNotes.map((n) => el('li', {}, n)))) : null,
    p.families.length ? familiesTable(p.families) : null,
    familiesSummary(p),
  ];
}

const selectAll = (e: Event) => (e.target as HTMLInputElement).select();
const clearError = (e: Event) => (e.target as HTMLInputElement).setCustomValidity('');
const leaveOnEnter = (e: KeyboardEvent) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); };

function swatch(rank: number) {
  const s = el('span', { className: 'swatch' });
  s.style.background = familyColor(rank);
  return s;
}

function familiesTable(list: Family[]) {
  /** Entrée descend d'une ligne dans la même colonne, comme dans un tableur. */
  const down = (column: string, i: number) => (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    const next = list[i + 1] && document.getElementById(`${column}-${list[i + 1].id}`);
    if (next) next.focus();
    else (e.target as HTMLInputElement).blur();
  };
  const choices = (side: string, f: Family) =>
    el('optgroup', { label: `À ${side} en entrant` }, ...UNIVERSES.filter((u) => u.side === side).map((u) => el('option', { value: u.id, selected: u.id === f.universe }, u.label)));
  return el('table', { className: 'families' },
    el('thead', {}, el('tr', {}, ...['Famille', 'Univers', 'Éléments', 'Palettes', ''].map((t) => el('th', { scope: 'col' }, t)))),
    el('tbody', {}, ...list.map((f, i) => el('tr', {},
      el('td', {}, swatch(i), el('input', { type: 'text', id: `nom-${f.id}`, maxLength: 60, ariaLabel: `Nom de la famille ${i + 1}`, defaultValue: f.name, onfocus: selectAll, onkeydown: down('nom', i), onchange: (e: Event) => {
        const input = e.target as HTMLInputElement;
        typeFamily(f.id, { name: input.value });
        // Un nom vidé reprend sa valeur d'avant.
        input.value = project!.families.find((g) => g.id === f.id)!.name;
      } })),
      el('td', {}, el('select', { id: `univers-${f.id}`, ariaLabel: `Univers de la famille ${i + 1}`, onchange: (e: Event) => typeFamily(f.id, { universe: (e.target as HTMLSelectElement).value as Universe | '' }) },
        el('option', { value: '', selected: !f.universe }, 'À choisir'), choices('droite', f), choices('gauche', f))),
      el('td', {}, el('input', { type: 'text', id: `elements-${f.id}`, size: 5, inputMode: 'numeric', placeholder: '?', ariaLabel: `Éléments de la famille ${i + 1}`, defaultValue: String(f.elements ?? ''), onfocus: selectAll, onkeydown: down('elements', i), oninput: clearError, onchange: (e: Event) => {
        const input = e.target as HTMLInputElement;
        const elements = readCount(input.value);
        if (elements === undefined) {
          input.setCustomValidity('Écris un nombre entier d’éléments');
          input.reportValidity();
          input.value = String(project!.families.find((g) => g.id === f.id)!.elements ?? '');
        } else typeFamily(f.id, { elements });
      } })),
      el('td', {}, el('input', { type: 'checkbox', id: `palettes-${f.id}`, ariaLabel: `Famille ${i + 1} sur palettes, en 80 cm`, checked: f.pallet, onchange: (e: Event) => typeFamily(f.id, { pallet: (e.target as HTMLInputElement).checked }) })),
      el('td', {}, el('button', { ariaLabel: `Retirer la famille ${i + 1}`, title: 'Retirer', onclick: () => change(removeFamily(project!, f.id)) }, '×')),
    ))),
  );
}

/** Les faces en 80 cm demandent plusieurs calculs : le moteur s'en charge, l'écran reste fluide. */
async function spreadOut() {
  const asked = project!;
  busy = 'Répartition des familles';
  render();
  try {
    const { zones } = await engine.ask<Project>({ type: 'spread', project: asked });
    busy = '';
    // Une zone retouchée pendant le calcul garde sa retouche.
    change({ ...project!, spread: true, zones: project!.zones === asked.zones ? zones : project!.zones });
  } catch (e) {
    error = (e as Error).message;
  } finally {
    busy = '';
    render();
  }
}

/** Lance la répartition, puis dit ce qui n'a pas trouvé sa place. */
function spreadReport(p: Project) {
  const go = el('button', { id: 'repartir', className: p.spread ? '' : 'main', disabled: !!busy, onclick: () => void spreadOut() }, p.spread ? 'Répartir à nouveau' : 'Répartir les familles sur le plan');
  const s = spreadOf(p);
  if (!s) return [go, el('p', { className: 'soft' }, 'Les faces en palettes cochées à l’étape 4 seront recalculées.')];
  const names = (m: Map<string, number>) => p.families.filter((f) => m.has(f.id)).map((f) => `${f.name} ${m.get(f.id)}`).join(', ');
  const sum = (m: Map<string, number>) => [...m.values()].reduce((a, v) => a + v, 0);
  const homeless = new Set(s.homeless);
  const missing = new Map([...s.missing].filter(([id]) => !homeless.has(id)));
  const say = (text: string, level = '') => el('p', { className: `notice ${level}`, role: 'status' }, text);
  return [
    s.lost ? say('L’entrée ou l’allée centrale manque : impossible de savoir où sont la droite et la gauche. Place l’entrée à l’étape 3, ou donne aux zones le nom d’un univers.', 'red') : null,
    homeless.size ? say(`Sans univers, donc pas placées : ${p.families.filter((f) => homeless.has(f.id)).map((f) => f.name).join(', ')}.`) : null,
    missing.size ? say(`${count(sum(missing), 'élément')} sans place : ${names(missing)}. ${s.free ? 'Il reste de la place, mais de l’autre côté ou dans une zone réservée à un autre univers.' : 'Agrandis les zones ou réduis les familles.'}`, 'red') : null,
    s.shallow.size ? say(`En rouge sur le plan, palettes posées sur moins de 80 cm : ${names(s.shallow)}.`, 'red') : null,
    !s.lost && !s.missing.size ? say('Toutes les familles sont placées.', 'ok') : null,
    el('p', { className: 'soft' }, `${count(s.free, 'élément')} sans famille, en blanc sur le plan.`),
    el('div', { className: 'row' }, go, el('button', { onclick: () => change({ ...project!, spread: false }) }, 'Retirer les couleurs')),
  ].filter((n) => n !== null);
}

/** Ce que demandent les familles, face à ce qui est posé sur le plan. */
function familiesSummary(p: Project) {
  const box = el('div', { id: 'bilan', className: p.families.length ? 'card' : '' });
  if (!p.families.length) return box;
  const n = needs(p.families);
  box.append(
    el('h3', {}, 'Total'),
    el('p', {}, el('b', {}, `${count(n.total, 'élément demandé', 'éléments demandés')}`), n.pallets ? `, dont ${n.pallets} sur palettes (80 cm)` : '', '.'),
    el('p', { className: 'soft' }, `${n.byUniverse.map((u) => `${u.label} ${u.elements}`).join(', ')}.`),
    el('p', { className: 'soft' }, 'Gondoles murales comprises, têtes de gondole exclues.'),
  );
  if (n.empty) box.append(el('p', { className: 'notice' }, `${count(n.empty, 'famille')} sans nombre d’éléments.`));
  const now = planted(p) ? planting(p) : null;
  const sums = now?.zones.map((z) => tally(z.planted.layout)) ?? [];
  const put = sums.reduce((a, t) => a + t.elements, 0) + (now?.walls.length ?? 0);
  if (!put) box.append(el('p', { className: 'soft' }, 'Aucune gondole n’est encore posée sur le plan : la comparaison viendra avec l’étape 4.'));
  else {
    const gap = put - n.total;
    box.append(el('p', { className: gap < 0 ? 'notice red' : 'notice ok' }, `${count(put, 'élément posé', 'éléments posés')} sur le plan : ${gap < 0 ? `il en manque ${-gap}` : gap ? `il en reste ${gap} de libre${gap > 1 ? 's' : ''}` : 'le compte est bon'}.`));
    const pallets = sums.reduce((a, t) => a + t.pallets, 0);
    if (!p.spread && pallets < n.pallets) box.append(el('p', { className: 'notice' }, `Palettes : ${count(pallets, 'élément')} en 80 cm sur le plan pour ${n.pallets} demandés. La répartition passera les faces utiles en 80 cm.`));
    box.append(...spreadReport(p));
  }
  return box;
}

const HINTS: Record<Tool, string> = {
  choisir: '',
  mesurer: 'Clique sur les deux bouts de la cote. Échap pour arrêter.',
  poteau: 'Clique à l’endroit du poteau : il s’aimante sur les files. Alt pour le poser librement.',
  issue: 'Clique à l’endroit de l’issue.',
  entree: 'Clique à l’endroit où les clients entrent dans la surface de vente.',
  fixe: 'Dessine le meuble en glissant d’un coin à l’autre.',
  mur: 'Dessine le mur en glissant d’un coin à l’autre.',
  zone: 'Dessine la zone à remplir en glissant d’un coin à l’autre. Les angles s’aimantent sur les meubles, maintiens Alt pour l’éviter.',
  principale: 'Dessine l’allée principale en glissant d’un coin à l’autre, 2,40 m de large au moins.',
  allee: 'Dessine l’allée centrale en glissant d’un coin à l’autre. Elle restera libre.',
  contour: 'Clique sur chaque angle, double-clique pour finir. Un point se glisse, un « + » en ajoute un, Retour arrière retire le dernier ou celui que tu as choisi.',
};

function plan() {
  const t = (id: Tool, label: string) => el('button', { ariaPressed: String(tool === id), onclick: () => setTool(id) }, label);
  const tools = el(
    'div',
    { className: 'tools' },
    el('button', { onclick: () => view.zoom(1.5), ariaLabel: 'Agrandir' }, '+'),
    el('button', { onclick: () => view.zoom(1 / 1.5), ariaLabel: 'Réduire' }, '−'),
    el('button', { onclick: () => view.fit(project!.outline.length ? bounds(project!.outline) : undefined) }, 'Tout voir'),
    el('button', { ariaPressed: String(original()), onclick: () => (original() ? light((i) => SHOWN.has(project!.roles[i])) : light(() => true)) }, 'Plan d’origine'),
    ...(step === 'verifier' ? [t('poteau', '+ Poteau'), t('issue', '+ Issue'), t('fixe', '+ Meuble fixe'), t('mur', '+ Mur'), t('entree', '+ Entrée'), t('contour', 'Contour')] : []),
    ...(tool === 'contour' && view.trace.points
      ? [
          el('button', { onclick: () => view.removePoint() }, view.trace.chosen ? 'Retirer ce point' : 'Retirer le dernier point'),
          el('button', { className: 'main', disabled: view.trace.points < 3, onclick: () => view.closeOutline() }, 'Terminer le contour'),
        ]
      : []),
    ...(step === 'implanter' && project!.walls ? [t('zone', '+ Zone'), t('allee', '+ Allée centrale'), t('principale', '+ Allée principale')] : []),
  );
  view.root.querySelectorAll('.tools, .hint').forEach((n) => n.remove());
  view.root.append(tools);
  if (HINTS[tool]) view.root.append(el('p', { className: 'hint', role: 'status' }, HINTS[tool]));
  return view.root;
}

window.addEventListener('keydown', (e) => {
  if (!project || (e.target as HTMLElement).matches('input, select')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (!(tool === 'contour' && view.removePoint())) undo();
  } else if (e.key === 'Escape') {
    tool = 'choisir';
    selected = null;
    measured = null;
    view.cancel();
    render();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && view.removePoint()) {
    e.preventDefault();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && project.items.some((i) => i.id === selected)) {
    e.preventDefault();
    settle(selected!, remove);
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && step === 'implanter' && selected?.startsWith('m')) {
    e.preventDefault();
    dropWalls([planting(project).walls[Number(selected.slice(1))]]);
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && project.zones.some((z) => z.id === selected)) {
    e.preventDefault();
    dropZone(selected!);
  }
});
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  root.querySelector('.welcome')?.classList.add('over');
});
window.addEventListener('dragleave', () => root.querySelector('.welcome')?.classList.remove('over'));
window.addEventListener('drop', (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files[0];
  if (!f || busy) return;
  if (project && /\.(csv|txt)$/i.test(f.name)) void importFamilies(f);
  else void open(f);
});
window.addEventListener('beforeunload', (e) => {
  if (dirty) e.preventDefault();
});

render();
