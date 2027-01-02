import { centre, dist, nearestOnSegment, turn, type Pt, type Rect } from '../core/geometry.ts';
import { attract } from '../core/layout/attract.ts';
import { familyColor, type Family } from '../core/families.ts';
import type { Spread } from '../core/layout/spread.ts';
import type { WallPiece } from '../core/layout/walls.ts';
import type { Planted, Zone } from '../core/layout/zones.ts';
import type { Item, Project } from '../core/project.ts';
import { dominantAngle } from '../core/readPlan.ts';
import { postFiles, snapToFiles, type PostFiles } from '../core/snap.ts';
import type { View } from './messages.ts';

export type Tool = 'choisir' | 'mesurer' | 'poteau' | 'issue' | 'entree' | 'fixe' | 'mur' | 'contour' | 'zone' | 'allee' | 'principale';

/** Ce que montre l'étape d'implantation. */
export interface Planting {
  zones: ShownZone[];
  walls: WallPiece[];
  /** Allées en cul-de-sac, par zone. */
  deadEnds: Map<string, Pt[]>;
  /** Vrai tant que les murales ne sont qu'une proposition. */
  draft: boolean;
  /** Familles réparties, à l'étape qui les montre. */
  spread?: { list: Family[]; on: Spread };
}

/** Une zone et ce que le moteur y a posé. */
export interface ShownZone {
  zone: Zone;
  planted: Planted;
}

export interface ViewEvents {
  draw(view: View, width: number, height: number): Promise<ImageBitmap | null>;
  snap(at: Pt, reach: number): Promise<Pt | null>;
  select(id: string | null): void;
  place(id: string, r: Rect): void;
  create(kind: Exclude<Tool, 'choisir' | 'mesurer' | 'contour'>, r: Rect): void;
  outline(p: Pt[]): void;
  measured(a: Pt, b: Pt): void;
  /** Le tracé en cours ou le point choisi a changé : les boutons du contour sont à revoir. */
  traced(): void;
}

const COLORS = { poteau: '#1d47c4', issue: '#14683f', entree: '#8a1f6a', fixe: '#7a4b00', mur: '#16202c' } as const;
const RED = '#c8141b';
const GRIP = 7;
/** Portée de l'aimant des files de poteaux, en pixels. */
const MAGNET = 14;

/** Rang du point le plus proche, s'il est à portée. */
function nearestTo(points: Pt[], s: Pt, reach: number): number | null {
  let best: number | null = null;
  points.forEach((q, i) => {
    if (dist(q, s) < reach && (best === null || dist(q, s) < dist(points[best], s))) best = i;
  });
  return best;
}

type Drag =
  | { kind: 'pan'; x: number; y: number; view: View; moved: boolean }
  | { kind: 'move'; id: string; from: Pt; start: Rect; now: Rect }
  | { kind: 'grip'; id: string; fixed: Pt; now: Rect }
  | { kind: 'new'; from: Pt; now: Rect }
  | { kind: 'vertex'; index: number; points: Pt[]; from: Pt; moved: boolean; added: boolean };

/** Le plan à l'écran : le fond vient du moteur, les éléments reconnus sont posés dessus. */
export class PlanView {
  readonly root = document.createElement('section');
  private base = document.createElement('canvas');
  private over = document.createElement('canvas');
  private view: View = { x: 0, y: 0, k: 1 };
  private image: { bitmap: ImageBitmap; view: View; ratio: number } | null = null;
  private whole: { bitmap: ImageBitmap; view: View; ratio: number } | null = null;
  private project: Project | null = null;
  /** Zones à l'écran pendant l'implantation ; les éléments du plan ne se modifient plus alors. */
  private planting: Planting | null = null;
  /** Angles du mobilier dessiné par l'architecte, pour l'aimant. */
  private corners0 = new Float32Array();
  private caught: Pt | null = null;
  private page = { width: 1, height: 1 };
  private selected: string | null = null;
  private tool: Tool = 'choisir';
  private drag: Drag | null = null;
  private points: Pt[] = [];
  /** Point du contour choisi, dans le tracé en cours ou dans le contour existant. */
  private vertex: number | null = null;
  private files: PostFiles | null = null;
  private free = false;
  private cursor: Pt | null = null;
  private timer = 0;
  private drawing = 0;

  constructor(private on: ViewEvents) {
    this.root.className = 'plan';
    this.root.setAttribute('aria-label', 'Plan du magasin');
    this.over.className = 'over';
    this.over.tabIndex = 0;
    this.root.append(this.base, this.over);
    new ResizeObserver(() => this.resize()).observe(this.root);
    this.over.addEventListener('pointerdown', (e) => this.down(e));
    this.over.addEventListener('pointermove', (e) => this.move(e));
    this.over.addEventListener('pointerup', () => this.up());
    this.over.addEventListener('pointerleave', () => this.drag || ((this.cursor = null), this.paint()));
    this.over.addEventListener('pointercancel', () => ((this.drag = null), this.paint()));
    this.over.addEventListener('dblclick', (e) => this.double(e));
    this.over.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
  }

  open(width: number, height: number) {
    this.page = { width, height };
    this.image = this.whole = null;
  }

  show(project: Project, selected: string | null, tool: Tool, planting: Planting | null) {
    this.planting = planting;
    this.caught = null;
    if (tool !== this.tool) this.points = [];
    if (tool !== this.tool || selected !== this.selected || (tool === 'choisir' && project.outline.length !== this.project?.outline.length)) this.vertex = null;
    if (project.items !== this.project?.items || project.outline !== this.project?.outline || project.scale !== this.project.scale) {
      this.files = postFiles(project.items.filter((i) => i.kind === 'poteau'), dominantAngle(project.outline), project.scale);
    }
    this.project = project;
    this.selected = selected;
    this.tool = tool;
    this.over.style.cursor = tool === 'choisir' ? 'grab' : 'crosshair';
    this.paint();
  }

  /** Mobilier d'origine sur lequel aimanter les zones. */
  magnets(corners: Float32Array<ArrayBuffer>) {
    this.corners0 = corners;
  }

  /** Aimante l'angle d'une zone sur les meubles, les gondoles posées et le contour. */
  private magnet(p: Pt, e: PointerEvent, own: string | null): Pt {
    this.caught = null;
    if (e.altKey || !this.planting || !this.project) return p;
    const rects: Rect[] = [
      ...this.project.items.filter((i) => i.kind === 'fixe' || i.kind === 'mur'),
      ...this.planting.walls,
      ...this.planting.zones.flatMap(({ zone, planted: { layout, toPage } }) => (zone.id === own ? [] : zone.kind !== 'gondoles' ? [zone] : layout.rows.flatMap((r) => r.runs).map(toPage))),
    ];
    const { at, caught } = attract(p, rects, this.corners0, 10 / this.view.k);
    if (caught) this.caught = at;
    return at;
  }

  /** Redessine le fond, par exemple quand un calque change. */
  async refresh() {
    const w = this.base.clientWidth, h = this.base.clientHeight;
    if (!w || !h) return;
    await this.detail();
    // Une vue d'ensemble reste en réserve, pour ne jamais montrer de blanc en se déplaçant.
    const ratio = 1.5;
    const k = Math.min(w / this.page.width, h / this.page.height) * ratio;
    const view = { x: 0, y: 0, k };
    const bitmap = await this.on.draw(view, Math.ceil(this.page.width * k), Math.ceil(this.page.height * k));
    if (bitmap) this.whole = { bitmap, view, ratio: 1 };
    this.paint();
  }

  fit(r?: Rect) {
    const box = r ?? { x0: 0, y0: 0, x1: this.page.width, y1: this.page.height };
    const w = this.base.clientWidth, h = this.base.clientHeight;
    const k = Math.min(w / (box.x1 - box.x0), h / (box.y1 - box.y0)) * 0.94;
    const c = centre(box);
    this.view = { k, x: c.x - w / 2 / k, y: c.y - h / 2 / k };
    this.later(0);
    this.paint();
  }

  /** Amène un élément au centre, avec de quoi le situer autour. */
  focus(r: Rect, around: number) {
    const c = centre(r);
    const half = Math.max(around, r.x1 - r.x0, r.y1 - r.y0);
    this.fit({ x0: c.x - half, y0: c.y - half, x1: c.x + half, y1: c.y + half });
  }

  zoom(factor: number, at = { x: this.base.clientWidth / 2, y: this.base.clientHeight / 2 }) {
    const p = this.toPage(at);
    const k = Math.min(400, Math.max(0.3, this.view.k * factor));
    this.view = { k, x: p.x - at.x / k, y: p.y - at.y / k };
    this.later();
    this.paint();
  }

  /** Ce que les boutons du contour peuvent faire en ce moment. */
  get trace() {
    return { points: this.points.length, chosen: this.vertex !== null };
  }

  /** Retire le point choisi ou, pendant le tracé, le dernier posé. Faux s'il n'y a rien à retirer. */
  removePoint(): boolean {
    if (this.tool === 'contour') {
      if (!this.points.length) return false;
      const gone = this.vertex ?? this.points.length - 1;
      this.points = this.points.filter((_, i) => i !== gone);
      this.vertex = null;
      this.on.traced();
      return true;
    }
    const o = this.project?.outline ?? [];
    if (!this.editsOutline() || this.vertex === null || o.length <= 3) return false;
    const gone = this.vertex;
    this.vertex = null;
    this.on.outline(o.filter((_, i) => i !== gone));
    return true;
  }

  cancel() {
    this.points = [];
    this.vertex = null;
    this.drag = null;
    this.paint();
  }

  private resize() {
    const r = devicePixelRatio || 1;
    for (const c of [this.base, this.over]) {
      c.width = Math.max(1, Math.round(c.clientWidth * r));
      c.height = Math.max(1, Math.round(c.clientHeight * r));
    }
    this.later(0);
    this.paint();
  }

  private later(ms = 140) {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.detail(), ms);
  }

  private async detail() {
    if (!this.project || !this.base.clientWidth) return;
    const mine = ++this.drawing;
    const ratio = devicePixelRatio || 1;
    const view = { ...this.view };
    const bitmap = await this.on.draw({ ...view, k: view.k * ratio }, this.base.width, this.base.height);
    if (!bitmap || mine !== this.drawing) return;
    this.image = { bitmap, view, ratio };
    this.paint();
  }

  private toPage = (p: Pt): Pt => ({ x: this.view.x + p.x / this.view.k, y: this.view.y + p.y / this.view.k });
  private toScreen = (p: Pt): Pt => ({ x: (p.x - this.view.x) * this.view.k, y: (p.y - this.view.y) * this.view.k });
  private at = (e: MouseEvent): Pt => {
    const r = this.over.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  private wheel(e: WheelEvent) {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 30 : 1;
    this.zoom(Math.exp(-Math.max(-300, Math.min(300, e.deltaY * unit)) * 0.0018), this.at(e));
  }

  private screenRect(r: Rect) {
    const a = this.toScreen({ x: r.x0, y: r.y0 }), b = this.toScreen({ x: r.x1, y: r.y1 });
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  }

  /** Ce qui se choisit et se modifie en ce moment. */
  private boxes = (): (Rect & { id: string })[] => (this.planting ? [...this.planting.zones.map((z) => z.zone), ...(this.planting.draft ? [] : this.planting.walls.map((w, i) => ({ ...w, id: `m${i}` })))] : (this.project?.items ?? []));

  private hit(s: Pt): (Rect & { id: string }) | null {
    let best: (Rect & { id: string }) | null = null, size = Infinity;
    for (const i of this.boxes()) {
      const r = this.screenRect(i);
      const pad = Math.max(3, 9 - Math.min(r.w, r.h) / 2);
      if (s.x < r.x - pad || s.y < r.y - pad || s.x > r.x + r.w + pad || s.y > r.y + r.h + pad) continue;
      if (r.w * r.h < size) {
        size = r.w * r.h;
        best = i;
      }
    }
    return best;
  }

  private corners = (r: Rect): Pt[] => [
    { x: r.x0, y: r.y0 },
    { x: r.x1, y: r.y0 },
    { x: r.x1, y: r.y1 },
    { x: r.x0, y: r.y1 },
  ];

  private draws = () => this.tool === 'zone' || this.tool === 'allee' || this.tool === 'principale';

  /** Sommets modifiables en ce moment : ceux du tracé en cours, ou ceux du contour choisi. */
  private ring(): Pt[] | null {
    if (this.drag?.kind === 'vertex') return this.drag.points;
    return this.tool === 'contour' ? this.points : this.editsOutline() ? this.project!.outline : null;
  }

  /** Un « + » au milieu de chaque côté assez long pour le montrer : il ajoute un point. */
  private middles(ring: Pt[]): { after: number; at: Pt }[] {
    const sides = this.tool === 'contour' ? ring.slice(0, -1) : ring;
    return sides.flatMap((a, after) => {
      const b = ring[(after + 1) % ring.length];
      return dist(a, b) * this.view.k > 44 ? [{ after, at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }] : [];
    });
  }

  /** Prend le sommet ou le « + » qui se trouve sous le pointeur. */
  private grab(s: Pt, p: Pt): Drag | null {
    const ring = this.ring();
    if (!ring) return null;
    const points = ring.map((q) => ({ ...q }));
    const index = nearestTo(points.map(this.toScreen), s, GRIP + 4);
    // Revenir sur le premier point ferme le tracé : up() s'en charge si on ne l'a pas déplacé.
    if (index !== null) return { kind: 'vertex', index, points, from: s, moved: false, added: false };
    const middles = this.middles(ring);
    const k = nearestTo(middles.map((m) => this.toScreen(m.at)), s, GRIP + 4);
    if (k === null) return null;
    points.splice(middles[k].after + 1, 0, p);
    return { kind: 'vertex', index: middles[k].after + 1, points, from: s, moved: false, added: true };
  }

  private editsOutline = () => this.tool === 'choisir' && this.selected === 'contour';

  private down(e: PointerEvent) {
    if (e.button !== 0 && e.button !== 1) return;
    this.over.setPointerCapture(e.pointerId);
    this.over.focus({ preventScroll: true });
    const s = this.at(e), p = this.toPage(s);
    const pan: Drag = { kind: 'pan', x: s.x, y: s.y, view: { ...this.view }, moved: false };
    if (e.button === 1 || !this.project) {
      this.drag = pan;
      return;
    }
    if (this.tool === 'mesurer' || this.tool === 'contour') {
      // Un clic pose un point, un glissement déplace le plan : on le saura au relâchement.
      this.drag = (this.tool === 'contour' && this.grab(s, p)) || pan;
      this.paint();
      return;
    }
    if (this.tool !== 'choisir') {
      const q = this.draws() ? this.magnet(p, e, null) : p;
      this.drag = { kind: 'new', from: q, now: { x0: q.x, y0: q.y, x1: q.x, y1: q.y } };
      return;
    }
    const held = this.grab(s, p);
    if (held) {
      this.drag = held;
      this.paint();
      return;
    }
    const current = this.boxes().find((i) => i.id === this.selected);
    if (current && !current.id.startsWith('m')) {
      const c = this.corners(current);
      const k = c.findIndex((q) => dist(this.toScreen(q), s) < GRIP + 3);
      const r = this.screenRect(current);
      if (k >= 0 && Math.max(r.w, r.h) > 3 * GRIP) {
        this.drag = { kind: 'grip', id: current.id, fixed: c[(k + 2) % 4], now: current };
        return;
      }
    }
    const item = this.hit(s);
    // Une zone remplit souvent l'écran : la glisser déplace le plan, ses coins la redimensionnent.
    if (item && item.id === this.selected && !this.planting) this.drag = { kind: 'move', id: item.id, from: p, start: item, now: item };
    else this.drag = pan;
  }

  private move(e: PointerEvent) {
    const s = this.at(e), p = this.toPage(s);
    this.cursor = p;
    this.free = e.altKey;
    const d = this.drag;
    if (!d) {
      if (this.draws()) {
        this.magnet(p, e, null);
        this.paint();
      }
      if (this.tool === 'choisir') this.over.style.cursor = this.hit(s) || this.grab(s, p) ? 'pointer' : 'grab';
      if (this.points.length || this.tool === 'poteau') this.paint();
      return;
    }
    if (d.kind === 'pan') {
      if (!d.moved && Math.hypot(s.x - d.x, s.y - d.y) < 4) return;
      d.moved = true;
      this.view = { ...this.view, x: d.view.x - (s.x - d.x) / d.view.k, y: d.view.y - (s.y - d.y) / d.view.k };
      this.later();
    } else if (d.kind === 'move') {
      const dx = p.x - d.from.x, dy = p.y - d.from.y;
      d.now = this.onFiles({ x0: d.start.x0 + dx, y0: d.start.y0 + dy, x1: d.start.x1 + dx, y1: d.start.y1 + dy }, d.id);
    } else if (d.kind === 'grip') {
      const q = this.planting ? this.magnet(p, e, d.id) : p;
      d.now = { x0: d.fixed.x, y0: d.fixed.y, x1: q.x, y1: q.y };
    } else if (d.kind === 'new') {
      const q = this.draws() ? this.magnet(p, e, null) : p;
      d.now = { x0: d.from.x, y0: d.from.y, x1: q.x, y1: q.y };
    } else {
      if (!d.moved && dist(s, d.from) < 4) return;
      d.moved = true;
      d.points[d.index] = this.square(d.points, d.index, p);
    }
    this.paint();
  }

  /** Poteau ramené sur les files voisines ; la touche Alt le laisse libre. */
  private onFiles(r: Rect, id?: string): Rect {
    const files = this.postGuides(id);
    if (!files || this.free) return r;
    const c = centre(r), { at } = snapToFiles(files, c, MAGNET / this.view.k);
    return { x0: r.x0 + at.x - c.x, y0: r.y0 + at.y - c.y, x1: r.x1 + at.x - c.x, y1: r.y1 + at.y - c.y };
  }

  /** Files à suivre pendant qu'on pose un poteau, ou qu'on en déplace un : il ne se guide pas sur lui-même. */
  private postGuides(id?: string): PostFiles | null {
    if (!id) return this.tool === 'poteau' ? this.files : null;
    const posts = this.project!.items.filter((i) => i.kind === 'poteau');
    if (!posts.some((i) => i.id === id)) return null;
    return postFiles(posts.filter((i) => i.id !== id), this.files!.angle, this.project!.scale);
  }

  /** Aligne un sommet sur ses voisins quand il en est tout près : les murs sont presque toujours droits. */
  private square(points: Pt[], index: number, p: Pt): Pt {
    const near = 8 / this.view.k;
    const a = points[(index + points.length - 1) % points.length], b = points[(index + 1) % points.length];
    const pick = (v: number, c: number[]) => c.find((w) => Math.abs(w - v) < near) ?? v;
    return { x: pick(p.x, [a.x, b.x]), y: pick(p.y, [a.y, b.y]) };
  }

  private up() {
    const d = this.drag;
    this.drag = null;
    this.caught = null;
    if (!d || !this.project) return;
    if (d.kind === 'pan') {
      if (d.moved) return;
      const s = { x: d.x, y: d.y };
      if (this.tool === 'mesurer') void this.measure(this.toPage(s));
      else if (this.tool === 'contour') this.corner(s);
      else {
        const item = this.hit(s);
        const edge = !item && !this.planting && this.nearOutline(s) !== null;
        this.on.select(item?.id ?? (edge ? 'contour' : null));
      }
    } else if (d.kind === 'move') {
      if (d.now !== d.start) this.on.place(d.id, d.now);
    } else if (d.kind === 'grip') this.on.place(d.id, d.now);
    else if (d.kind === 'vertex') this.drop(d);
    else this.create(d.now);
    this.paint();
  }

  private drop(d: Drag & { kind: 'vertex' }) {
    const tracing = this.tool === 'contour';
    if (tracing && d.index === 0 && !d.moved && d.points.length >= 3) return this.closeOutline();
    this.vertex = d.index;
    if (tracing) {
      this.points = d.points;
      this.on.traced();
    } else if (d.moved || d.added) {
      const kept = this.vertex;
      this.on.outline(d.points);
      // Le point reste choisi, pour pouvoir le retirer aussitôt.
      this.vertex = kept;
      this.on.traced();
    } else this.on.traced();
  }

  private create(r: Rect) {
    const kind = this.tool;
    if (kind === 'choisir' || kind === 'mesurer' || kind === 'contour') return;
    const mark = kind === 'issue' || kind === 'entree';
    const u = 1 / this.project!.scale;
    const small = Math.hypot(r.x1 - r.x0, r.y1 - r.y0) * this.view.k < 6;
    if (small && kind !== 'poteau' && !mark) return;
    if (small || mark) {
      // Un simple clic suffit : le poteau prend la taille des autres, l'issue une taille de repère.
      const model = this.project!.items.filter((i) => i.kind === 'poteau').sort((a, b) => dist(centre(a), { x: r.x0, y: r.y0 }) - dist(centre(b), { x: r.x0, y: r.y0 }))[0];
      const w = mark ? 0.9 * u : model ? model.x1 - model.x0 : 0.3 * u;
      const h = mark ? 0.9 * u : model ? model.y1 - model.y0 : 0.3 * u;
      r = { x0: r.x0 - w / 2, y0: r.y0 - h / 2, x1: r.x0 + w / 2, y1: r.y0 + h / 2 };
    }
    if (kind === 'poteau') r = this.onFiles(r);
    this.on.create(kind, r);
  }

  private async measure(p: Pt) {
    const q = (await this.on.snap(p, 12 / this.view.k)) ?? p;
    this.points = this.points.length >= 2 ? [q] : [...this.points, q];
    if (this.points.length === 2) this.on.measured(this.points[0], this.points[1]);
    this.paint();
  }

  private corner(s: Pt) {
    const p = this.toPage(s);
    this.points = [...this.points, this.points.length ? this.square([...this.points.slice(-1), p, this.points[0]], 1, p) : p];
    this.vertex = null;
    this.on.traced();
  }

  /** Ferme le tracé en cours. */
  closeOutline() {
    const p = this.points.filter((q, i, l) => !i || dist(q, l[i - 1]) * this.view.k > 3);
    if (p.length < 3) return;
    this.points = [];
    this.vertex = null;
    this.on.outline(p);
  }

  private nearOutline(s: Pt): number | null {
    const o = this.project?.outline ?? [];
    for (let i = 0; i < o.length; i++) {
      const a = this.toScreen(o[i]), b = this.toScreen(o[(i + 1) % o.length]);
      if (dist(nearestOnSegment(a, b, s), s) < 7) return i;
    }
    return null;
  }

  /** Double-clic : ferme le contour en cours, ou ajoute et retire un sommet. */
  private double(e: MouseEvent) {
    const s = this.at(e);
    if (this.tool === 'contour') {
      // Le premier clic a posé ou repris le dernier point ; ailleurs, on est en train de retoucher.
      const last = this.points[this.points.length - 1];
      if (last && dist(this.toScreen(last), s) < GRIP + 8) this.closeOutline();
      return;
    }
    if (!this.editsOutline()) return;
    const o = this.project!.outline;
    const index = o.findIndex((q) => dist(this.toScreen(q), s) < GRIP + 4);
    if (index >= 0) return;
    const edge = this.nearOutline(s);
    if (edge !== null) this.on.outline([...o.slice(0, edge + 1), this.toPage(s), ...o.slice(edge + 1)]);
  }

  private paint() {
    requestAnimationFrame(() => this.paintNow());
  }

  private paintNow() {
    const ratio = devicePixelRatio || 1;
    const b = this.base.getContext('2d')!;
    b.setTransform(1, 0, 0, 1, 0, 0);
    b.fillStyle = '#ffffff';
    b.fillRect(0, 0, this.base.width, this.base.height);
    for (const im of [this.whole, this.image]) {
      if (!im) continue;
      const z = (this.view.k * ratio) / (im.view.k * im.ratio);
      const x = (im.view.x - this.view.x) * this.view.k * ratio, y = (im.view.y - this.view.y) * this.view.k * ratio;
      b.fillRect(x, y, im.bitmap.width * z, im.bitmap.height * z);
      b.drawImage(im.bitmap, x, y, im.bitmap.width * z, im.bitmap.height * z);
    }
    const c = this.over.getContext('2d')!;
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, this.over.width, this.over.height);
    const p = this.project;
    if (!p) return;
    c.font = '600 12px Arial, sans-serif';
    c.textBaseline = 'middle';
    this.paintOutline(c, p);
    for (const i of p.items) this.paintItem(c, i);
    if (this.planting) {
      this.paintWalls(c, this.planting);
      for (const z of this.planting.zones) this.paintZone(c, z);
      this.paintFamilies(c);
      for (const q of [...this.planting.deadEnds.values()].flat()) this.paintDeadEnd(c, this.toScreen(q));
    }
    this.paintDraft(c, p);
    if (this.caught) {
      const s = this.toScreen(this.caught);
      c.beginPath();
      c.arc(s.x, s.y, 7, 0, 7);
      c.strokeStyle = '#c2187a';
      c.lineWidth = 3;
      c.stroke();
    }
  }

  private path(c: CanvasRenderingContext2D, pts: Pt[], close: boolean) {
    c.beginPath();
    for (const q of pts) {
      const s = this.toScreen(q);
      c.lineTo(s.x, s.y);
    }
    if (close) c.closePath();
  }

  private paintOutline(c: CanvasRenderingContext2D, p: Project) {
    const pts = this.drag?.kind === 'vertex' ? this.drag.points : p.outline;
    if (pts.length < 2 || this.tool === 'contour') return;
    this.path(c, pts, true);
    c.strokeStyle = p.outlineOk ? '#1d47c4' : RED;
    c.lineWidth = this.selected === 'contour' ? 4 : 2.5;
    c.setLineDash(p.outlineOk ? [] : [10, 5]);
    c.stroke();
    c.setLineDash([]);
    if (this.editsOutline()) this.paintRing(c, pts);
  }

  private paintRing(c: CanvasRenderingContext2D, pts: Pt[]) {
    if (this.drag?.kind !== 'vertex')
      for (const m of this.middles(pts)) {
        const s = this.toScreen(m.at);
        c.beginPath();
        c.arc(s.x, s.y, 7, 0, 7);
        c.fillStyle = '#fff';
        c.strokeStyle = '#1d47c4';
        c.lineWidth = 1.5;
        c.fill();
        c.stroke();
        c.beginPath();
        c.moveTo(s.x - 3.5, s.y);
        c.lineTo(s.x + 3.5, s.y);
        c.moveTo(s.x, s.y - 3.5);
        c.lineTo(s.x, s.y + 3.5);
        c.stroke();
      }
    const on = this.drag?.kind === 'vertex' ? this.drag.index : this.vertex;
    pts.forEach((q, i) => this.grip(c, this.toScreen(q), i === on));
  }

  private grip(c: CanvasRenderingContext2D, s: Pt, on = false) {
    c.fillStyle = on ? '#1d47c4' : '#fff';
    c.strokeStyle = '#16202c';
    c.lineWidth = 1.5;
    c.fillRect(s.x - GRIP / 2, s.y - GRIP / 2, GRIP, GRIP);
    c.strokeRect(s.x - GRIP / 2, s.y - GRIP / 2, GRIP, GRIP);
  }

  private paintItem(c: CanvasRenderingContext2D, item: Item) {
    const d = this.drag;
    const r0: Rect = d && (d.kind === 'move' || d.kind === 'grip') && d.id === item.id ? d.now : item;
    const r = this.screenRect(r0);
    const color = item.doubt ? RED : COLORS[item.kind];
    const on = item.id === this.selected;
    c.strokeStyle = c.fillStyle = color;
    const mark = item.kind === 'issue' || item.kind === 'entree';
    if (mark) {
      const m = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
      c.beginPath();
      c.arc(m.x, m.y, Math.max(6, Math.min(14, r.w / 2)), 0, 7);
      c.fill();
      this.tag(c, `${item.kind === 'entree' ? 'Entrée' : item.name || 'Issue'}${item.up ? ` · ${item.up} UP` : ''}`, m.x + 12, m.y + (item.kind === 'entree' ? 18 : 0), color);
    } else {
      // Un poteau reste repérable même vu de loin.
      const min = item.kind === 'poteau' ? 7 : 2;
      const w = Math.max(min, Math.abs(r.w)), h = Math.max(min, Math.abs(r.h));
      const x = Math.min(r.x, r.x + r.w) - (w - Math.abs(r.w)) / 2, y = Math.min(r.y, r.y + r.h) - (h - Math.abs(r.h)) / 2;
      c.globalAlpha = item.kind === 'poteau' ? 0.55 : 0.14;
      c.fillRect(x, y, w, h);
      c.globalAlpha = 1;
      c.lineWidth = on ? 3 : item.doubt ? 2 : 1.5;
      c.strokeRect(x, y, w, h);
      if (item.kind === 'poteau' && item.doubt) {
        c.beginPath();
        c.arc(x + w / 2, y + h / 2, Math.max(14, w), 0, 7);
        c.lineWidth = 2.5;
        c.stroke();
      }
      if (item.name && (on || w > c.measureText(item.name).width)) this.tag(c, item.name, x + 4, y + 10, color);
    }
    if (on && !mark) for (const q of this.corners(r0)) this.grip(c, this.toScreen(q));
    if (on && mark) {
      c.beginPath();
      c.arc(r.x + r.w / 2, r.y + r.h / 2, Math.max(6, Math.min(14, r.w / 2)) + 4, 0, 7);
      c.lineWidth = 2;
      c.stroke();
    }
  }

  /** Couleur de ce que porte un élément ; indéfini hors de l'étape des familles. */
  private stock(id: string | null | undefined, deep: boolean): { fill: string; wrong: boolean } | undefined {
    const s = this.planting?.spread;
    if (!s || id === undefined) return undefined;
    const rank = s.list.findIndex((f) => f.id === id);
    return rank < 0 ? { fill: '#fff', wrong: false } : { fill: familyColor(rank), wrong: s.list[rank].pallet && !deep };
  }

  /** Nom de chaque famille sur ses gondoles, là où il y a la place de le lire. */
  private paintFamilies(c: CanvasRenderingContext2D) {
    const s = this.planting?.spread;
    if (!s) return;
    for (const b of s.on.blocks) {
      const name = s.list.find((f) => f.id === b.family)?.name;
      const r = this.screenRect(b.box);
      const high = r.h > r.w;
      if (!name || Math.min(r.w, r.h) < 9) continue;
      let text = name;
      while (text.length > 2 && c.measureText(text).width > Math.max(r.w, r.h) - 6) text = `${text.replace(/…$/, '').slice(0, -1)}…`;
      if (text.length < Math.min(4, name.length)) continue;
      c.save();
      c.translate(r.x + r.w / 2, r.y + r.h / 2);
      if (high) c.rotate(-Math.PI / 2);
      c.fillStyle = '#16202c';
      c.fillText(text, -c.measureText(text).width / 2, 0);
      c.restore();
    }
  }

  private paintWalls(c: CanvasRenderingContext2D, { walls, draft, spread }: Planting) {
    const run = this.selected?.startsWith('m') ? walls[Number(this.selected.slice(1))]?.run : undefined;
    c.setLineDash(draft ? [3, 2] : []);
    for (const [i, w] of walls.entries()) {
      const r = this.screenRect(w);
      const on = w.run === run;
      const held = spread && this.stock(spread.on.walls[i], false);
      c.fillStyle = held?.fill ?? (w.cut ? '#f6c56b' : '#d9cdea');
      c.strokeStyle = on ? '#1d47c4' : held?.wrong ? RED : '#54407a';
      c.lineWidth = on ? (`m${i}` === this.selected ? 4 : 2) : held?.wrong ? 2 : 1;
      c.fillRect(r.x, r.y, r.w, r.h);
      c.strokeRect(r.x, r.y, r.w, r.h);
    }
    c.setLineDash([]);
  }

  /** Panneau d'impasse au milieu de l'allée. */
  private paintDeadEnd(c: CanvasRenderingContext2D, s: Pt) {
    c.beginPath();
    c.arc(s.x, s.y, 8, 0, 7);
    c.fillStyle = RED;
    c.fill();
    c.fillStyle = '#fff';
    c.fillRect(s.x - 5, s.y - 1.5, 10, 3);
  }

  private paintZone(c: CanvasRenderingContext2D, { zone, planted: { layout, toPage } }: ShownZone) {
    const on = zone.id === this.selected;
    const box: Rect = this.drag?.kind === 'grip' && this.drag.id === zone.id ? this.drag.now : zone;
    const b = this.screenRect(box);
    const moving = box !== zone;
    if (zone.kind !== 'gondoles') {
      c.fillStyle = '#1d47c414';
      c.fillRect(b.x, b.y, b.w, b.h);
    }
    if (!moving) {
      c.lineWidth = 1;
      const carried = this.planting?.spread?.on.zones.get(zone.id);
      for (const [i, p] of layout.pieces.entries()) {
        const held = p.kind === 'element' ? this.stock(carried?.[i], p.pallet) : undefined;
        const r = this.screenRect(toPage(p));
        c.fillStyle = held?.fill ?? (p.cut ? '#f6c56b' : p.kind === 'tete' ? '#8fa3b8' : p.pallet ? '#b9dcc6' : '#e4ebf5');
        c.strokeStyle = held?.wrong ? RED : '#33475c';
        c.lineWidth = held?.wrong ? 2 : 1;
        c.fillRect(r.x, r.y, r.w, r.h);
        if (Math.min(r.w, r.h) > 2.5) c.strokeRect(r.x, r.y, r.w, r.h);
      }
      for (const q of layout.covers) {
        const r = this.screenRect(toPage(q));
        c.fillStyle = '#c9c9c9';
        c.strokeStyle = '#33475c';
        c.fillRect(r.x, r.y, r.w, r.h);
        c.strokeRect(r.x, r.y, r.w, r.h);
      }
      this.paintWidths(c, zone, { layout, toPage });
      for (const p of layout.exposed) {
        const r = this.screenRect(toPage(p));
        c.beginPath();
        c.arc(r.x + r.w / 2, r.y + r.h / 2, Math.max(14, r.w, r.h), 0, 7);
        c.strokeStyle = RED;
        c.lineWidth = 3;
        c.stroke();
      }
    }
    c.strokeStyle = layout.notices.some((n) => n.level === 'rouge') ? RED : '#1d47c4';
    c.lineWidth = on ? 2.5 : 1.5;
    c.setLineDash([8, 5]);
    c.strokeRect(b.x, b.y, b.w, b.h);
    c.setLineDash([]);
    if (Math.max(Math.abs(b.w), Math.abs(b.h)) > 60) this.tag(c, zone.name, Math.min(b.x, b.x + b.w) + 4, Math.min(b.y, b.y + b.h) - 12, '#1d47c4');
    if (on) for (const q of this.corners(box)) this.grip(c, this.toScreen(q));
  }

  /** Numéros de rangées et largeurs d'allées, dès qu'il y a la place de les lire. */
  private paintWidths(c: CanvasRenderingContext2D, zone: Zone, { layout, toPage }: Planted) {
    const cm = this.view.k / (this.project!.scale * 100);
    const flip = zone.direction === 'vertical';
    const runs = layout.rows.flatMap((r) => r.runs);
    if (!runs.length) return;
    const from = Math.min(...runs.map((r) => r.x0));
    const write = (x: number, y: number, text: string) => {
      const r = this.screenRect(toPage({ x0: x, y0: y, x1: x, y1: y }));
      this.tag(c, text, r.x - c.measureText(text).width / 2, r.y, '#16202c');
    };
    const m = (v: number) => (v / 100).toFixed(2).replace('.', ',');
    if (layout.rows.every((r) => (r.faces[0] + r.faces[1]) * cm > 20))
      layout.rows.forEach((r, i) => r.runs.length && write(r.runs[0].x0 + 25, r.from + r.faces[0], String(i + 1)));
    if (180 * cm > (flip ? 44 : 22)) for (const a of layout.aisles) write(from + 250, (a.from + a.to) / 2, m(a.to - a.from));
    if (240 * cm > (flip ? 22 : 44)) for (const a of layout.crossings) write((a.from + a.to) / 2, layout.rows[0].from + 50, m(a.to - a.from));
  }

  private tag(c: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
    const w = c.measureText(text).width;
    c.fillStyle = '#ffffffe6';
    c.fillRect(x - 3, y - 9, w + 6, 18);
    c.fillStyle = color;
    c.fillText(text, x, y);
  }

  /** Files de poteaux proposées pendant la pose : en trait fin, et en trait fort celles qui attirent. */
  private paintFiles(c: CanvasRenderingContext2D, p: Project) {
    const d = this.drag;
    const files = d?.kind === 'move' ? this.postGuides(d.id) : this.postGuides();
    if (!files) return;
    const at = d?.kind === 'move' ? centre(d.now) : d?.kind === 'new' ? centre(d.now) : this.cursor;
    const held = at && !this.free ? snapToFiles(files, at, MAGNET / this.view.k) : null;
    const box = [{ x: 0, y: 0 }, { x: this.base.clientWidth, y: 0 }, { x: 0, y: this.base.clientHeight }, { x: this.base.clientWidth, y: this.base.clientHeight }]
      .map((s) => turn(this.toPage(s), files.angle));
    const span = (k: 'x' | 'y') => [Math.min(...box.map((q) => q[k])), Math.max(...box.map((q) => q[k]))];
    const [x0, x1] = span('x'), [y0, y1] = span('y');
    const rule = (a: Pt, b: Pt, on: boolean) => {
      const s = this.toScreen(turn(a, -files.angle)), e = this.toScreen(turn(b, -files.angle));
      c.beginPath();
      c.moveTo(s.x, s.y);
      c.lineTo(e.x, e.y);
      c.strokeStyle = '#1d47c4';
      c.globalAlpha = on ? 1 : 0.35;
      c.lineWidth = on ? 2 : 1;
      c.setLineDash(on ? [] : [6, 5]);
      c.stroke();
    };
    for (const u of files.u) rule({ x: u, y: y0 }, { x: u, y: y1 }, held?.u === u);
    for (const v of files.v) rule({ x: x0, y: v }, { x: x1, y: v }, held?.v === v);
    c.globalAlpha = 1;
    c.setLineDash([]);
    if (held && !d) {
      const s = this.toScreen(held.at), r = Math.max(5, (0.15 / p.scale) * this.view.k);
      c.fillStyle = '#1d47c4';
      c.fillRect(s.x - r, s.y - r, 2 * r, 2 * r);
    }
  }

  private paintDraft(c: CanvasRenderingContext2D, p: Project) {
    this.paintFiles(c, p);
    c.strokeStyle = c.fillStyle = '#1d47c4';
    c.lineWidth = 2;
    if (this.drag?.kind === 'new') {
      const r = this.screenRect(this.drag.now);
      c.strokeRect(r.x, r.y, r.w, r.h);
      const m = (v: number) => (Math.abs(v) * p.scale).toFixed(2).replace('.', ',');
      const n = this.drag.now;
      this.tag(c, `${m(n.x1 - n.x0)} × ${m(n.y1 - n.y0)} m`, r.x + r.w + 10, r.y + r.h + 12, '#1d47c4');
    }
    const points = this.tool === 'contour' ? this.ring()! : this.points;
    if (!points.length) return;
    const loose = this.cursor && !this.drag && (this.tool === 'contour' || this.points.length === 1);
    const pts = loose ? [...points, this.cursor!] : points;
    this.path(c, pts, false);
    c.stroke();
    if (this.tool === 'contour') this.paintRing(c, points);
    else for (const q of points) this.grip(c, this.toScreen(q));
    if (this.tool === 'mesurer' && pts.length === 2) {
      const a = this.toScreen(pts[0]), b = this.toScreen(pts[1]);
      this.tag(c, `${(dist(pts[0], pts[1]) * p.scale).toFixed(2).replace('.', ',')} m`, (a.x + b.x) / 2 + 8, (a.y + b.y) / 2 - 12, '#1d47c4');
    }
  }
}
