import { describe, expect, it } from 'vitest';
import { findEntry } from '../src/core/detect/entry.ts';
import type { Label } from '../src/core/detect/texts.ts';
import { meet } from '../src/core/layout/layout.ts';
import { proposeAisle } from '../src/core/layout/central.ts';
import { findDeadEnds } from '../src/core/layout/deadends.ts';
import { newZone, plantAll } from '../src/core/layout/zones.ts';
import { add, confirm, doubts, type Project } from '../src/core/project.ts';
import { openPlan, readPlan } from '../src/core/readPlan.ts';
import { M, OX, OY, shop } from './plan.ts';

const zone = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }];
const say = (text: string, x: number, y: number): Label => ({ text, x, y, size: 0.5, layer: 0 });

describe('entrée', () => {
  it('se lit en toutes lettres, avant les autres indices', () => {
    const e = findEntry([say('ACCUEIL', 5, 32), say('SANS ACHAT', 10, 31), say('Entrée', 30, 31), say('Entrée magasin', 20, 33)], 1, zone, [])!;
    expect(e).toMatchObject({ x: 20, y: 30 });
    expect(e.doubt).toMatch(/supposée/);
  });
  it('se déduit d’une sortie sans achat, et se cale sur l’issue voisine', () => {
    expect(findEntry([say('SANS ACHAT', 10, 31)], 1, zone, [{ x: 13, y: 30 }, { x: 30, y: 30 }])).toMatchObject({ x: 13, y: 30 });
  });
  it('ignore les grilles d’entrée d’air et les mots trop loin', () => {
    expect(findEntry([say('entrée', 0, 10), say("VB grille d'", 0, 11), say('Entrée', 20, 50), say('Entrée', 20, 15)], 1, zone, [])).toBeNull();
  });
});

describe('allée centrale proposée', () => {
  const scene = shop();
  const raw = openPlan(scene, 'essai');
  const ok = doubts(raw).reduce<Project>((q, d) => confirm(q, d.id), raw);
  const at = (x: number, y: number) => add(ok, { kind: 'entree', name: '', up: null, x0: OX + (x - 0.45) * M, y0: OY + (y - 0.45) * M, x1: OX + (x + 0.45) * M, y1: OY + (y + 0.45) * M }).project;

  it('fait 12 m, part de l’entrée et s’arrête au pourtour d’en face', () => {
    const r = proposeAisle(at(15, 30))!;
    expect((r.x1 - r.x0) / M).toBeCloseTo(12, 3);
    expect(r.x0 < OX + 13.6 * M && r.x1 > OX + 16.4 * M).toBe(true);
    expect((r.y0 - OY) / M).toBeGreaterThan(2.5);
    expect((r.y0 - OY) / M).toBeLessThan(3.3);
    expect((r.y1 - OY) / M).toBeCloseTo(30, 0);
  });
  it('se glisse entre les files de poteaux quand c’est possible', () => {
    const wide = { ...at(15, 30) };
    wide.items = wide.items.filter((i) => i.kind !== 'poteau' || Math.abs((i.x0 + i.x1) / 2 - OX - 20 * M) > M);
    const r = proposeAisle(wide)!;
    expect(wide.items.filter((i) => i.kind === 'poteau' && meet(i, r))).toEqual([]);
  });
  it('part aussi d’un mur de côté', () => {
    const r = proposeAisle(at(0, 15))!;
    expect((r.y1 - r.y0) / M).toBeCloseTo(12, 3);
    expect(r.x1).toBeGreaterThan(OX + 30 * M);
  });
  it('attend une entrée validée', () => {
    expect(proposeAisle(ok)).toBeNull();
    const p = at(15, 30);
    expect(proposeAisle({ ...p, items: p.items.map((i) => (i.kind === 'entree' ? { ...i, doubt: 'x' } : i)) })).toBeNull();
  });
  it('garde l’entrée placée à la main à la relecture', () => {
    expect(readPlan(scene, at(15, 30)).items.filter((i) => i.kind === 'entree')).toHaveLength(1);
  });
});

describe('culs-de-sac', () => {
  const raw = openPlan(shop(), 'essai');
  const base = doubts(raw).reduce<Project>((q, d) => confirm(q, d.id), raw);
  const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0: OX + x0 * M, y0: OY + y0 * M, x1: OX + x1 * M, y1: OY + y1 * M });
  const p = newZone(base, box(10, 11, 30, 22), 'horizontal').project;

  it('ne signale rien quand on sort des deux côtés', () => {
    const all = plantAll(p);
    expect(all.get('z1')!.layout.rows.length).toBeGreaterThan(1);
    expect(findDeadEnds(p, all, []).size).toBe(0);
  });
  it('signale les allées dont un bout est bouché', () => {
    const all = plantAll(p);
    // Un mur posé après coup contre les têtes de gauche.
    const shut = add(p, { kind: 'mur', name: '', up: null, ...box(9, 5, 10.1, 28) }).project;
    const n = all.get('z1')!.layout.aisles.length;
    expect(findDeadEnds(shut, all, []).get('z1')!.length).toBeGreaterThanOrEqual(n);
  });
  it('se tait sans issue connue', () => {
    const none = { ...p, items: p.items.filter((i) => i.kind !== 'issue') };
    expect(findDeadEnds(none, plantAll(none), []).size).toBe(0);
  });
});
