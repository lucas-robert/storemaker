import { describe, expect, it } from 'vitest';
import type { Rect } from '../src/core/geometry.ts';
import { attract } from '../src/core/layout/attract.ts';
import { meet } from '../src/core/layout/layout.ts';
import { findKeeps, plantWalls, type Walls } from '../src/core/layout/walls.ts';
import { newZone } from '../src/core/layout/zones.ts';
import { add, confirm, doubts, type Project } from '../src/core/project.ts';
import { openPlan } from '../src/core/readPlan.ts';
import { NONE, SceneBuilder } from '../src/core/scene.ts';
import { M, OX, OY, shop } from './plan.ts';

const raw = openPlan(shop(), 'essai');
const ok = doubts(raw).reduce<Project>((q, d) => confirm(q, d.id), raw);
const on = (v: Partial<Walls> = {}): Walls => ({ on: true, keep: [], skip: [], ...v });
const wide = (r: Rect, by: number): Rect => ({ x0: r.x0 - by * M, y0: r.y0 - by * M, x1: r.x1 + by * M, y1: r.y1 + by * M });

describe('gondoles murales', () => {
  const walls = plantWalls(ok, on());

  it('garnit les quatre murs sans rien superposer', () => {
    expect(walls.length).toBeGreaterThan(70);
    expect(walls.filter((a, i) => walls.some((b, j) => j > i && meet(a, wide(b, -0.001))))).toEqual([]);
    for (const k of ok.items.filter((i) => i.kind !== 'issue')) expect(walls.filter((w) => meet(w, wide(k, -0.011)))).toEqual([]);
  });

  it('ne pose rien tant que le plan n’est pas validé ou si l’utilisateur refuse', () => {
    expect(plantWalls(raw, on())).toEqual([]);
    expect(plantWalls(ok, on({ on: false }))).toEqual([]);
  });

  it('garde 2,40 m devant, face aux meubles fixes', () => {
    for (const k of ok.items.filter((i) => i.kind === 'fixe')) {
      const facing = walls.filter((w) => w.x1 > k.x0 && w.x0 < k.x1 && (w.y1 <= k.y0 || w.y0 >= k.y1));
      for (const w of facing) expect(Math.max(k.y0 - w.y1, w.y0 - k.y1) / M).toBeGreaterThanOrEqual(2.38);
    }
  });

  it('dégage les issues, les portes et les RIA', () => {
    const exit = ok.items.find((i) => i.kind === 'issue')!;
    const c = { x: (exit.x0 + exit.x1) / 2, y: (exit.y0 + exit.y1) / 2 };
    expect(walls.some((w) => meet(w, { x0: c.x - 0.9 * M, x1: c.x + 0.9 * M, y0: c.y - 1.2 * M, y1: c.y + 1.2 * M }))).toBe(false);
    const door = { x: OX + 15 * M, y: OY - 1 * M, label: 'porte' as const };
    const zone = { x0: OX + 14.05 * M, x1: OX + 15.95 * M, y0: OY, y1: OY + 0.5 * M };
    expect(walls.some((w) => meet(w, zone))).toBe(true);
    expect(plantWalls(ok, on({ keep: [door] })).some((w) => meet(w, zone))).toBe(false);
    expect(plantWalls(ok, on({ keep: [{ ...door, y: OY - 5 * M }] }))).toHaveLength(walls.length);
  });

  it('creuse l’élément devant un poteau de façade, sans déplacer sa face avant', () => {
    const cut = walls.find((w) => w.cut && w.y0 < OY + 1 * M && w.x1 - w.x0 > w.y1 - w.y0)!;
    const whole = walls.find((w) => !w.cut && w.y0 < OY + 1 * M && w.x1 - w.x0 > w.y1 - w.y0)!;
    expect(cut.y1).toBeCloseTo(whole.y1, 3);
    expect(cut.y0).toBeGreaterThan(whole.y0);
  });

  it('retire les éléments choisis sans bouger les autres', () => {
    const gone = walls[5];
    const left = plantWalls(ok, on({ skip: [{ x: (gone.x0 + gone.x1) / 2, y: (gone.y0 + gone.y1) / 2 }] }));
    const spot = (w: Rect) => [w.x0, w.y0, w.x1, w.y1].join();
    expect(left.map(spot)).toEqual(walls.filter((w) => w !== gone).map(spot));
  });

  it('laisse l’allée centrale ouverte', () => {
    const aisle = { x0: OX + 14 * M, y0: OY - 1 * M, x1: OX + 26 * M, y1: OY + 31 * M };
    const p = newZone(ok, aisle, 'vertical', 'allee').project;
    expect(plantWalls(p, on()).some((w) => meet(w, wide(aisle, -0.02)))).toBe(false);
  });

  it('ne bouche pas une caisse posée à cheval sur le contour', () => {
    const p = add(ok, { kind: 'fixe', name: 'Caisse', up: null, x0: OX + 14 * M, y0: OY - 3 * M, x1: OX + 16 * M, y1: OY - 0.2 * M }).project;
    const zone = { x0: OX + 13.1 * M, x1: OX + 16.9 * M, y0: OY, y1: OY + 0.5 * M };
    expect(walls.some((w) => meet(w, zone))).toBe(true);
    expect(plantWalls(p, on()).some((w) => meet(w, zone))).toBe(false);
  });

  it('suit un meuble fixe ajouté après coup', () => {
    const p = add(ok, { kind: 'fixe', name: '', up: null, x0: OX + 10 * M, y0: OY + 1 * M, x1: OX + 14 * M, y1: OY + 2 * M }).project;
    expect(plantWalls(p, on()).length).toBeLessThan(walls.length);
  });
});

it('lit les portes et les RIA écrits, pas les portes condamnées', () => {
  const b = new SceneBuilder(100, 100);
  const layer = b.layerOf('T');
  for (const str of ['RIA', 'Porte coupe feu 1 h', 'PORTE A combler', 'Porte auto à reboucher', 'porte-étiquette', 'vertical à portes', 'aria'])
    b.text({ str, x: 10, y: 10, angle: 0, size: 2, width: 10, color: 0, layer, clip: NONE });
  expect(findKeeps(b.build()).map((k) => k.label)).toEqual(['ria', 'porte']);
});

describe('aimant', () => {
  const box = { x0: 10, y0: 10, x1: 20, y1: 40 };
  const none = new Float32Array();
  it('prend l’angle le plus proche', () => {
    expect(attract({ x: 21, y: 9 }, [box], none, 2)).toEqual({ at: { x: 20, y: 10 }, caught: true });
    expect(attract({ x: 51, y: 50 }, [box], Float32Array.from([50, 50]), 2).at).toEqual({ x: 50, y: 50 });
  });
  it('suit un bord loin des angles', () => {
    expect(attract({ x: 21, y: 25 }, [box], none, 2)).toEqual({ at: { x: 20, y: 25 }, caught: true });
  });
  it('ne fait rien trop loin', () => {
    expect(attract({ x: 30, y: 25 }, [box], none, 2)).toEqual({ at: { x: 30, y: 25 }, caught: false });
  });
});
