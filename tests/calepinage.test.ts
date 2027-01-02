import { describe, expect, it } from 'vitest';
import type { Rect } from '../src/core/geometry.ts';
import { currentDirection } from '../src/core/layout/direction.ts';
import { layOut, RULES, type Layout, type LayoutInput } from '../src/core/layout/layout.ts';
import { editZone, faceKey, newZone, headsByZone, plantAll, tally, type Zone } from '../src/core/layout/zones.ts';
import { load, save } from '../src/core/file.ts';
import { confirm, doubts, type Project } from '../src/core/project.ts';
import { openPlan } from '../src/core/readPlan.ts';
import { M, OX, OY, shop } from './plan.ts';

/** Tailles en mètres, pour lire les essais comme un plan. */
const zone = (length: number, width: number, v: Partial<LayoutInput> = {}): LayoutInput => ({
  length: length * 100, width: width * 100, posts: [], obstacles: [], outline: [], aisle: 180, cross: 240, sides: true, pallets: [], reserved: [], setback: RULES.setback, ...v,
});
const cm = (v: number) => Math.round(v * 1000) / 10;
const post = (x: number, y: number, size = 0.3): Rect => ({ x0: cm(x - size / 2), y0: cm(y - size / 2), x1: cm(x + size / 2), y1: cm(y + size / 2) });
const reds = (l: Layout) => l.notices.filter((n) => n.level === 'rouge');
const widths = (l: Layout) => l.aisles.map((a) => a.to - a.from);
const meet = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Relit une implantation sans rien croire du moteur : seules les pièces posées comptent. */
function check(z: LayoutInput, l: Layout) {
  const around = z.obstacles.map((o) => ({ x0: o.x0 - 180, y0: o.y0 - 180, x1: o.x1 + 180, y1: o.y1 + 180 }));
  expect(l.pieces.filter((p) => p.x0 < 0 || p.y0 < 0 || p.x1 > z.length || p.y1 > z.width)).toEqual([]);
  expect(l.pieces.filter((p) => [...z.posts, ...around].some((q) => meet(p, q)))).toEqual([]);
  expect(l.pieces.filter((p, i) => l.pieces.some((q, j) => j > i && meet(p, q)))).toEqual([]);
  for (const w of widths(l)) expect(w).toBeGreaterThanOrEqual(RULES.aisle);
  for (const c of l.crossings) expect(c.to - c.from).toBeGreaterThanOrEqual(z.cross);
  for (const r of l.rows) {
    for (const run of r.runs) expect((run.x1 - run.x0 - 100) / 133).toBeLessThanOrEqual(15);
    for (let i = 1; i < r.runs.length; i++) expect(r.runs[i].x0 - r.runs[i - 1].x1).toBeGreaterThanOrEqual(z.cross);
  }
  if (!l.rows.length || reds(l).length) return;
  const held = (q: Rect) => l.rows.some((r) => r.runs.some((b) => b.x0 <= q.x0 && b.y0 <= q.y0 && b.x1 >= q.x1 && b.y1 >= q.y1));
  // Un poteau collé à un meuble fixe n'est pas dans une allée.
  const stuck = (q: Rect) => z.obstacles.some((o) => meet(q, { x0: o.x0 - 31, y0: o.y0 - 31, x1: o.x1 + 31, y1: o.y1 + 31 }));
  for (const q of z.posts) expect(stuck(q) || held({ x0: Math.max(0, q.x0), y0: Math.max(0, q.y0), x1: Math.min(Math.floor(z.length), q.x1), y1: Math.min(Math.floor(z.width), q.y1) })).toBe(true);
}

describe('calepinage sans poteau', () => {
  const l = layOut(zone(30, 45));

  it('donne l’exemple chiffré annoncé : 15 rangées, 570 éléments, 60 têtes', () => {
    expect(tally(l)).toMatchObject({ rows: 15, elements: 570, heads: 60, cut: 0, narrow: 0 });
    expect(l.crossings).toHaveLength(1);
    expect(l.notices).toEqual([]);
    check(zone(30, 45), l);
  });

  it('partage l’espace restant entre toutes les allées, bords compris', () => {
    const all = [l.rows[0].from, ...widths(l), 4500 - l.rows[14].from - 100];
    expect(Math.max(...all) - Math.min(...all)).toBeLessThanOrEqual(1);
  });

  it('vise 2,00 m quand on le demande, et s’en approche au mieux', () => {
    const t = layOut(zone(30, 45, { aisle: 200 }));
    expect(t.rows).toHaveLength(14);
    for (const w of widths(t)) expect(Math.abs(w - 207)).toBeLessThanOrEqual(1);
    const mean = (aisle: number) => { const w = widths(layOut(zone(30, 45, { aisle }))); return w.reduce((a, b) => a + b, 0) / w.length; };
    for (const aim of [180, 200, 220, 240, 260, 300]) expect(Math.abs(mean(aim) - aim)).toBeLessThan(20);
  });

  it('ne descend jamais sous 1,80 m, même quand les poteaux serrent', () => {
    const posts = [4, 15, 26, 37].map((y) => post(5, y));
    const t = layOut(zone(20, 42, { posts, aisle: 200 }));
    expect(reds(t)).toEqual([]);
    expect(Math.min(...widths(t))).toBeGreaterThanOrEqual(180);
  });

  it('ne dépasse jamais 15 éléments par face', () => {
    for (const length of [21, 24, 27, 42, 70]) {
      const z = zone(length, 12);
      check(z, layOut(z));
    }
    expect(layOut(zone(24, 12)).crossings).toHaveLength(0);
  });

  it('finit une rangée avec un élément moins large quand il entre', () => {
    const t = layOut(zone(1 + 5 * 1.33 + 0.7, 5));
    expect(tally(t)).toMatchObject({ elements: 12, narrow: 2 });
  });

  it('peut se passer d’allée sur les côtés', () => {
    const t = layOut(zone(30, 45, { sides: false }));
    expect(t.rows).toHaveLength(16);
    expect(t.rows[0].from).toBe(0);
  });

  it('explique pourquoi une zone est trop petite', () => {
    expect(layOut(zone(30, 3)).notices[0].text).toMatch(/trop étroite.*4,60/);
    expect(layOut(zone(1.5, 10)).notices[0].text).toMatch(/trop courte/);
  });
});

describe('faces palettes', () => {
  it('creuse la face entière à 80 cm et élargit la tête', () => {
    const z = zone(30, 45, { pallets: ['2b', '3a'] });
    const l = layOut(z);
    check(z, l);
    const deep = l.pieces.filter((p) => p.pallet);
    expect(deep).toHaveLength(38);
    expect(deep.every((p) => p.y1 - p.y0 === 80)).toBe(true);
    const head = l.pieces.find((p) => p.row === 2 && p.kind === 'tete')!;
    expect(head.y1 - head.y0).toBe(130);
  });

  it('vise 2,20 m devant les palettes, et prévient quand ça ne tient pas', () => {
    const wide = layOut(zone(15, 9.1, { pallets: ['0b'] }));
    expect(wide.rows).toHaveLength(2);
    expect(wide.aisles[0].to - wide.aisles[0].from).toBeGreaterThanOrEqual(220);
    const tight = layOut(zone(15, 7.8, { pallets: ['0b'] }));
    expect(tight.notices[0].text).toMatch(/palettes/);
  });
});

describe('poteaux', () => {
  it('cale les rangées sur les files', () => {
    const posts = [6, 17.5, 29, 40].flatMap((y) => [4, 26].map((x) => post(x, y)));
    const z = zone(30, 44, { posts });
    const l = layOut(z);
    expect(reds(l)).toEqual([]);
    check(z, l);
    expect(l.rows.length).toBeGreaterThanOrEqual(13);
    expect(tally(l).cut).toBeGreaterThan(0);
    expect(l.covers.length).toBe(0);
  });

  it('perd un élément devant un poteau plutôt qu’une rangée entière, et le compte', () => {
    const posts = [6, 17.5, 29, 40].map((y) => post(4, y));
    const l = layOut(zone(30, 45, { posts }));
    expect(l.rows.length).toBe(layOut(zone(30, 44, { posts })).rows.length + 1);
    expect(tally(l).elements + tally(l).heads + l.covers.length).toBe(l.rows.length * 42);
    expect(l.covers.length).toBe(1);
  });

  it('garde le même alignement côté allée devant un poteau', () => {
    const z = zone(15, 5, { posts: [post(7, 2.5)] });
    const l = layOut(z);
    const cut = l.pieces.filter((p) => p.cut);
    expect(cut).toHaveLength(2);
    expect(Math.min(...cut.map((p) => p.y0))).toBe(l.rows[0].from);
    expect(cut.every((p) => p.y1 - p.y0 === 35)).toBe(true);
  });

  it('décale l’allée transversale quand un poteau s’y trouve', () => {
    const z = zone(30, 5, { posts: [post(15, 2.5)] });
    const l = layOut(z);
    check(z, l);
    expect(reds(l)).toEqual([]);
    expect(l.crossings).toHaveLength(1);
  });

  it('accepte une rangée au bord quand un poteau l’impose, et le dit', () => {
    const z = zone(15, 20, { posts: [post(7, 0.6)] });
    const l = layOut(z);
    check(z, l);
    expect(l.notices.some((n) => /impose une rangée/.test(n.text))).toBe(true);
  });

  it('refuse plutôt que de laisser un poteau dans une allée', () => {
    const l = layOut(zone(15, 20, { posts: [post(7, 8), post(7, 9.9)] }));
    expect(l.pieces).toEqual([]);
    expect(reds(l)).toHaveLength(1);
    expect(l.exposed).toHaveLength(1);
  });

  it('tient les règles sur 150 zones tirées au hasard', () => {
    let seed = 7;
    const rnd = (a: number, b: number) => a + ((seed = (seed * 48271) % 2147483647) / 2147483647) * (b - a);
    let planted = 0;
    for (let k = 0; k < 150; k++) {
      const length = rnd(8, 40), width = rnd(6, 30);
      const px = rnd(6, 14), py = rnd(9, 13), x0 = rnd(0, px), y0 = rnd(0, py), size = rnd(0.2, 0.5);
      const posts: Rect[] = [];
      for (let x = x0; x < length; x += px) for (let y = y0; y < width; y += py) posts.push(post(x, y + rnd(-0.05, 0.05), size));
      const ox = rnd(0, length), oy = rnd(0, width);
      const obstacles = k % 3 ? [] : [{ x0: ox * 100, y0: oy * 100, x1: (ox + 2) * 100, y1: (oy + 1) * 100 }];
      const z = zone(length, width, { posts, obstacles, sides: k % 2 === 0, pallets: k % 5 ? [] : ['1a', '1b'] });
      const l = layOut(z);
      check(z, l);
      if (l.rows.length) planted++;
    }
    expect(planted).toBeGreaterThan(110);
  });
});

describe('murs et meubles fixes', () => {
  it('contourne un meuble en gardant une tête à chaque bout', () => {
    const z = zone(20, 20, { obstacles: [{ x0: 900, y0: 900, x1: 1100, y1: 1100 }] });
    const l = layOut(z);
    check(z, l);
    for (const r of l.rows) for (const run of r.runs) expect(l.pieces.filter((p) => p.kind === 'tete' && p.y0 === run.y0 && p.x0 >= run.x0 && p.x1 <= run.x1)).toHaveLength(2);
    expect(l.notices.some((n) => /raccourcies/.test(n.text))).toBe(true);
  });

  it('laisse la place des murales et du pourtour le long du contour', () => {
    const outline = [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 3000 }, { x: 0, y: 3000 }];
    const l = layOut(zone(30, 30, { outline }));
    expect(l.pieces.length).toBeGreaterThan(0);
    for (const p of l.pieces) expect(Math.min(p.x0, p.y0, 3000 - p.x1, 3000 - p.y1)).toBeGreaterThanOrEqual(RULES.setback - 1);
  });

  it('suit un contour en L', () => {
    const outline = [{ x: -500, y: -500 }, { x: 3500, y: -500 }, { x: 3500, y: 1500 }, { x: 1800, y: 1500 }, { x: 1800, y: 3500 }, { x: -500, y: 3500 }];
    const z = zone(30, 30, { outline });
    const l = layOut(z);
    check(z, l);
    expect(l.pieces.some((p) => p.x1 > 1800 - 289 && p.y1 > 1500 - 289)).toBe(false);
    expect(l.pieces.some((p) => p.y0 > 2000)).toBe(true);
  });
});

const plant = (p: Project, z: Zone) => plantAll(p).get(z.id) ?? null;

describe('zones du projet', () => {
  const scene = shop();
  const raw = openPlan(scene, 'essai');
  const ok = doubts(raw).reduce<Project>((q, d) => confirm(q, d.id), raw);
  const rect = { x0: OX + 5 * M, y0: OY + 3 * M, x1: OX + 35 * M, y1: OY + 27 * M };

  it('n’implante rien tant que le plan n’est pas validé', () => {
    const a = newZone(raw, rect, 'vertical');
    expect(plant(a.project, a.project.zones[0])).toBeNull();
  });

  it.each(['horizontal', 'vertical'] as const)('replace les gondoles sur la page (%s)', (direction) => {
    const { project } = newZone(ok, rect, direction);
    const planted = plant(project, project.zones[0])!;
    expect(reds(planted.layout)).toEqual([]);
    const posts = project.items.filter((i) => i.kind === 'poteau');
    expect(planted.layout.pieces.length).toBeGreaterThan(50);
    for (const p of planted.layout.pieces) {
      const q = planted.toPage(p);
      expect(q.x0 >= rect.x0 - 1e-6 && q.y1 <= rect.y1 + 1e-6).toBe(true);
      expect(posts.some((i) => meet(q, { x0: i.x0 + 1e-3, y0: i.y0 + 1e-3, x1: i.x1 - 1e-3, y1: i.y1 - 1e-3 }))).toBe(false);
    }
    const e = planted.toPage(planted.layout.pieces.find((p) => p.kind === 'element' && !p.narrow)!);
    expect((direction === 'horizontal' ? e.x1 - e.x0 : e.y1 - e.y0) * project.scale).toBeCloseTo(1.33, 5);
  });

  it('ne descend pas sous les largeurs minimales', () => {
    const { project, id } = newZone(ok, rect, 'vertical');
    expect(editZone(project, id, { aisle: 100, cross: 200 }).zones[0]).toMatchObject({ aisle: 180, cross: 240 });
    expect(project.zones[0].aisle).toBe(200);
  });

  it('ne superpose pas deux zones : la seconde laisse un passage autour de la première', () => {
    const half = { ...rect, x1: OX + 18 * M };
    let { project } = newZone(ok, half, 'vertical');
    project = newZone(project, rect, 'vertical').project;
    const all = plantAll(project);
    const [a, b] = project.zones.map((z) => all.get(z.id)!).map((q) => q.layout.pieces.map(q.toPage));
    expect(a.length && b.length).toBeGreaterThan(0);
    const far = 1.78 * M;
    expect(b.some((q) => a.some((r) => meet(q, { x0: r.x0 - far, y0: r.y0 - far, x1: r.x1 + far, y1: r.y1 + far })))).toBe(false);
  });

  it('réserve une allée principale, et refuse qu’elle soit trop étroite', () => {
    const lane = (w: number) => ({ x0: rect.x0, y0: OY + 14 * M, x1: rect.x1, y1: OY + (14 + w) * M });
    const p = newZone(newZone(ok, lane(2.4), 'horizontal', 'principale').project, rect, 'vertical').project;
    const all = plantAll(p);
    expect(all.get('z1')!.layout.notices).toEqual([]);
    const g = all.get('z2')!;
    expect(g.layout.pieces.length).toBeGreaterThan(20);
    expect(g.layout.pieces.map(g.toPage).some((q) => q.y0 < lane(2.4).y1 - 0.05 && q.y1 > lane(2.4).y0 + 0.05)).toBe(false);
    const thin = newZone(ok, lane(2), 'horizontal', 'principale').project;
    expect(plantAll(thin).get('z1')!.layout.notices[0]).toMatchObject({ level: 'rouge' });
  });

  it('nomme les zones et garde le nom choisi', () => {
    let p = newZone(ok, rect, 'vertical').project;
    p = newZone(p, rect, 'vertical', 'allee').project;
    expect(p.zones.map((z) => z.name)).toEqual(['Zone 1', 'Allée centrale']);
    p = editZone(p, 'z1', { name: ' Épicerie ' });
    p = editZone(p, 'z1', { kind: 'allee' });
    expect(p.zones[0].name).toBe('Épicerie');
    expect(editZone(p, 'z1', { name: '  ' }).zones[0].name).toBe('Épicerie');
  });

  it('compte les têtes de gondole par univers', () => {
    const left = { ...rect, x1: OX + 18 * M }, right = { ...rect, x0: OX + 22 * M };
    let p = newZone(newZone(ok, left, 'vertical').project, right, 'vertical').project;
    const each = () => headsByZone(p, plantAll(p));
    expect(each().map((h) => h.name)).toEqual(['Zone 1', 'Zone 2']);
    const sum = each().reduce((n, h) => n + h.heads, 0);
    p = editZone(editZone(p, 'z1', { name: 'DPH' }), 'z2', { name: 'DPH' });
    expect(each()).toEqual([{ name: 'DPH', heads: sum }]);
  });

  it('laisse l’allée centrale vide, et y signale un poteau', () => {
    const aisle = { x0: OX + 14 * M, y0: rect.y0, x1: OX + 26 * M, y1: rect.y1 };
    let p = newZone(ok, rect, 'horizontal').project;
    p = newZone(p, aisle, 'vertical', 'allee').project;
    const all = plantAll(p);
    const g = all.get('z1')!;
    expect(g.layout.pieces.length).toBeGreaterThan(20);
    expect(g.layout.pieces.map(g.toPage).some((q) => meet(q, { x0: aisle.x0 + 0.1, y0: aisle.y0, x1: aisle.x1 - 0.1, y1: aisle.y1 }))).toBe(false);
    const c = all.get('z2')!.layout;
    expect(c.pieces).toEqual([]);
    expect(c.notices.map((n) => n.level)).toEqual(['rouge']);
  });

  it('retrouve le sens des rayons dessinés par l’architecte', () => {
    const roles = scene.layers.map((l, i) => (l.name === 'RAYONS' ? 'gondole' : ok.roles[i]));
    expect(currentDirection(scene, roles, { x0: OX + 22 * M, y0: OY + 1 * M, x1: OX + 38 * M, y1: OY + 29 * M })).toBe('horizontal');
    expect(currentDirection(scene, roles, { x0: OX + 10 * M, y0: OY + 12 * M, x1: OX + 15 * M, y1: OY + 29 * M })).toBe('vertical');
  });

  it('enregistre les zones, et ouvre les fichiers qui n’en ont pas', () => {
    const { project, id } = newZone(ok, rect, 'vertical');
    const z = editZone(project, id, { pallets: [faceKey(1, 'a')] });
    expect(load(save(z, scene)).project.zones).toEqual(z.zones);
    const bare = { ...z, zones: z.zones.map(({ name: _n, kind: _k, ...q }) => q) } as unknown as Project;
    expect(load(save(bare, scene)).project.zones[0]).toMatchObject({ name: 'Zone 1', kind: 'gondoles' });
    const { zones: _, ...old } = ok;
    expect(load(save(old as Project, scene)).project.zones).toEqual([]);
  });
});
