import { dist, type Pt, type Rect } from '../core/geometry.ts';
import {
  add, area, confirm, describe, doubts, isValidated, KIND_LABEL, place, remove, setOutline, setScale,
  type Doubt, type Item, type Kind, type Project,
} from '../core/project.ts';
import { exitWidth } from '../core/detect/exits.ts';
import { ROLES, SHOWN, type Role } from '../core/roles.ts';
import type { Layer } from '../core/scene.ts';
import { Engine } from './engine.ts';
import { el } from './dom.ts';
import type { Opened } from './messages.ts';
import { PlanView, type Tool } from './view.ts';

type Step = 'echelle' | 'calques' | 'verifier' | 'implanter';

const STEPS: { id: Step; label: string }[] = [
  { id: 'echelle', label: '1. Échelle' },
  { id: 'calques', label: '2. Calques' },
  { id: 'verifier', label: '3. Vérifier' },
  { id: 'implanter', label: '4. Implanter' },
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

const engine = new Engine((text) => {
  busy = text;
  render();
});

const view = new PlanView({
  draw: (v, width, height) => engine.ask<ImageBitmap | null>({ type: 'draw', view: v, width, height, shown }),
  snap: (at, reach) => engine.ask<Pt | null>({ type: 'snap', at, reach }),
  select(id) {
    selected = id;
    if (id === 'contour' || project?.items.some((i) => i.id === id)) step = 'verifier';
    render();
  },
  place: (id, r) => change(place(project!, id, r)),
  create(kind, r) {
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
});

const ordered = (r: Rect): Rect => ({ x0: Math.min(r.x0, r.x1), y0: Math.min(r.y0, r.y1), x1: Math.max(r.x0, r.x1), y1: Math.max(r.y0, r.y1) });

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
  if (!last.items.some((i) => i.id === selected)) selected = null;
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

async function exportPlan() {
  busy = 'Export du plan nettoyé';
  render();
  try {
    const bytes = await engine.ask<Uint8Array<ArrayBuffer>>({ type: 'save', project: project! });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    a.download = `${project!.name.replace(/[\\/:*?"<>|]/g, '-') || 'plan'}.storemaker`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    dirty = false;
  } catch (e) {
    error = (e as Error).message;
  } finally {
    busy = '';
    render();
  }
}

function pick() {
  const input = el('input', { type: 'file', accept: '.pdf,.storemaker' });
  input.onchange = () => input.files?.[0] && void open(input.files[0]);
  input.click();
}

/* ---------- Écrans ---------- */

function render() {
  const keep = document.activeElement?.id;
  const caret = (document.activeElement as HTMLInputElement | null)?.selectionStart;
  const scroll = root.querySelector('aside')?.scrollTop ?? 0;
  if (!project) root.replaceChildren(welcome());
  else {
    root.replaceChildren(header(project), el('main', {}, panel(project), plan()));
    view.show(project, selected, tool);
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
              step = s.id;
              tool = 'choisir';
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
      el('button', { onclick: undo, disabled: !past.length || !!busy, title: 'Ctrl + Z' }, 'Annuler'),
      el('button', { onclick: pick, disabled: !!busy }, 'Ouvrir'),
      el('button', { onclick: () => void exportPlan(), disabled: !!busy }, 'Exporter le plan'),
    ),
  );
}

function panel(p: Project) {
  const body = step === 'echelle' ? scalePanel(p) : step === 'calques' ? layersPanel(p) : step === 'verifier' ? checkPanel(p) : plantPanel(p);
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
    !all.length ? el('button', { className: 'main', onclick: () => void exportPlan() }, 'Exporter le plan nettoyé') : null,
  ];
}

const SINGULAR: Record<Kind, string> = { poteau: 'Poteau', issue: 'Issue', fixe: 'Meuble fixe', mur: 'Mur' };

/** Fiche de l'élément choisi sur le plan. */
function details(p: Project) {
  if (selected === 'contour') {
    return el(
      'div',
      { className: 'card' },
      el('h3', {}, 'Contour de la surface de vente'),
      el('p', {}, p.outlineNote),
      el('p', { className: 'soft' }, 'Glisse un sommet pour le déplacer. Double-clique sur un bord pour en ajouter un, sur un sommet pour le retirer.'),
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
    item.kind !== 'issue' ? size('largeur', 'Largeur (m)', w, (v, i) => ({ x0: (i.x0 + i.x1 - v) / 2, x1: (i.x0 + i.x1 + v) / 2, y0: i.y0, y1: i.y1 })) : null,
    item.kind !== 'issue' ? size('hauteur', 'Hauteur sur le plan (m)', h, (v, i) => ({ x0: i.x0, x1: i.x1, y0: (i.y0 + i.y1 - v) / 2, y1: (i.y0 + i.y1 + v) / 2 })) : null,
    el('p', { className: 'soft' }, 'Glisse-le sur le plan pour corriger sa position.'),
    el(
      'div',
      { className: 'row' },
      item.doubt ? el('button', { className: 'main', onclick: () => settle(item.id, confirm) }, VERBS[item.kind]![0]) : null,
      el('button', { onclick: () => settle(item.id, remove) }, item.doubt ? VERBS[item.kind]![1] : 'Supprimer'),
    ),
  );
}

function plantPanel(_: Project) {
  return [
    el('h2', {}, 'Implanter'),
    el('p', { className: 'status done' }, 'Plan validé'),
    el('p', {}, 'Le calepinage des gondoles n’est pas encore construit : ce sera la prochaine étape de Storemaker.'),
    el('button', { className: 'main', onclick: () => void exportPlan() }, 'Exporter le plan nettoyé'),
  ];
}

const HINTS: Record<Tool, string> = {
  choisir: '',
  mesurer: 'Clique sur les deux bouts de la cote. Échap pour arrêter.',
  poteau: 'Clique à l’endroit du poteau, ou dessine-le en glissant.',
  issue: 'Clique à l’endroit de l’issue.',
  fixe: 'Dessine le meuble en glissant d’un coin à l’autre.',
  mur: 'Dessine le mur en glissant d’un coin à l’autre.',
  contour: 'Clique sur chaque angle de la surface de vente, double-clique pour finir. Glisse pour déplacer le plan.',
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
    ...(step === 'verifier' ? [t('poteau', '+ Poteau'), t('issue', '+ Issue'), t('fixe', '+ Meuble fixe'), t('mur', '+ Mur'), t('contour', 'Contour')] : []),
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
    undo();
  } else if (e.key === 'Escape') {
    tool = 'choisir';
    selected = null;
    measured = null;
    view.cancel();
    render();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && project.items.some((i) => i.id === selected)) {
    e.preventDefault();
    settle(selected!, remove);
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
  if (f && !busy) void open(f);
});
window.addEventListener('beforeunload', (e) => {
  if (dirty) e.preventDefault();
});

render();
