import { describe, expect, it } from 'vitest';
import { parseCsv } from '../src/core/families.ts';
import { centre } from '../src/core/geometry.ts';
import { spread, spreadFamilies, universeOf } from '../src/core/layout/spread.ts';
import { plantWalls } from '../src/core/layout/walls.ts';
import { editZone, newZone, plantAll, tally, type Direction } from '../src/core/layout/zones.ts';
import { add, confirm, doubts, type Project } from '../src/core/project.ts';
import { openPlan } from '../src/core/readPlan.ts';
import { M, OX, OY, shop } from './plan.ts';

/** Entrée en bas, allée centrale au milieu, une zone de chaque côté, sans meubles ni poteaux. */
const raw = openPlan(shop(), 'essai');
const ok = doubts(raw).reduce<Project>((q, d) => confirm(q, d.id), raw);
const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0: OX + x0 * M, y0: OY + y0 * M, x1: OX + x1 * M, y1: OY + y1 * M });
function store(csv: string, way: Direction = 'horizontal', walls = false): Project {
  let p: Project = { ...ok, items: [], walls: { on: walls, keep: [], skip: [] }, families: parseCsv(`Famille;Univers;Éléments;Palettes\n${csv}`).families };
  p = add(p, { kind: 'entree', name: '', up: null, ...box(19.5, 29.5, 20.5, 30.5) }).project;
  p = newZone(p, box(16, 3, 24, 30), 'vertical', 'allee').project;
  p = newZone(p, box(2.5, 3, 16, 27), way).project;
  return newZone(p, box(24, 3, 37.5, 27), way).project;
}
function run(p: Project) {
  const all = plantAll(p), walls = plantWalls(p);
  const s = spread(p, all, walls);
  /** Centres, en mètres, des éléments d'une famille, murales exclues. */
  const at = (name: string) => {
    const id = p.families.find((f) => f.name === name)!.id;
    return p.zones.flatMap((z) => (s.zones.get(z.id) ?? []).flatMap((f, i) => {
      const c = centre(all.get(z.id)!.toPage(all.get(z.id)!.layout.pieces[i]));
      return f === id ? [{ x: (c.x - OX) / M, y: (c.y - OY) / M, zone: z.id, piece: all.get(z.id)!.layout.pieces[i] }] : [];
    }));
  };
  return { s, all, walls, at };
}
const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;

describe.each(['horizontal', 'vertical'] as const)('répartition, rangées %s', (way) => {
  const p = store('Frais;Frais;8\nPâtes;Épicerie;12\nEau;Liquides;10\nLessive;DPH;9\nJouets;Bazar;11\nRobes;Textile;7', way);
  const { s, at } = run(p);

  it('donne à chaque famille son compte exact', () => {
    for (const f of p.families) expect(at(f.name)).toHaveLength(f.elements!);
    expect(s.missing.size).toBe(0);
    const total = [...plantAll(p).values()].reduce((n, q) => n + tally(q.layout).elements, 0);
    expect(s.free).toBe(total - 57);
  });
  it('met le non alimentaire à droite en entrant et l’alimentaire à gauche', () => {
    for (const n of ['Robes', 'Jouets', 'Lessive']) expect(at(n).every((c) => c.x > 24)).toBe(true);
    for (const n of ['Eau', 'Pâtes', 'Frais']) expect(at(n).every((c) => c.x < 16)).toBe(true);
  });
  it('va de l’entrée vers le fond', () => {
    const y = (n: string) => mean(at(n).map((c) => c.y));
    expect(y('Robes')).toBeGreaterThan(y('Jouets'));
    expect(y('Jouets')).toBeGreaterThan(y('Lessive'));
    expect(y('Eau')).toBeGreaterThan(y('Pâtes'));
    expect(y('Pâtes')).toBeGreaterThan(y('Frais'));
  });
});

it('retourne la droite et la gauche quand on entre par le haut', () => {
  const p = store('Robes;Textile;7\nEau;Liquides;5');
  const { at } = run({ ...p, items: p.items.map((i) => ({ ...i, ...box(19.5, -0.5, 20.5, 0.5) })) });
  expect(at('Robes').every((c) => c.x < 16)).toBe(true);
  expect(at('Eau').every((c) => c.x > 24)).toBe(true);
});

it('coupe en profondeur toutes les rangées qui suivent l’allée centrale', () => {
  const p = store('Yaourts;Frais;12\nPâtes;Épicerie;20\nEau;Liquides;16', 'vertical');
  const { all, at } = run(p);
  const faces = new Set(all.get('z2')!.layout.pieces.flatMap((e) => (e.side ? [`${e.row}${e.side}`] : []))).size;
  const ys = (n: string) => at(n).map((c) => c.y);
  expect(Math.min(...ys('Eau'))).toBeGreaterThan(Math.max(...ys('Pâtes')) - 1.4);
  expect(Math.min(...ys('Pâtes'))).toBeGreaterThan(Math.max(...ys('Yaourts')) - 1.4);
  expect(new Set(at('Eau').map((c) => `${c.piece.row}${c.piece.side}`)).size).toBe(faces);
});

it('réserve une zone à l’univers dont elle porte le nom', () => {
  expect(['Épicerie 2', 'zone DPH', 'Liquide', 'Zone 1', 'fraiseuse'].map(universeOf)).toEqual(['epicerie', 'dph', 'liquides', null, null]);
  const p = editZone(store('Pâtes;Épicerie;12\nRobes;Textile;7'), 'z3', { name: 'Épicerie' });
  const { s, at } = run(p);
  expect(at('Pâtes').every((c) => c.x > 24)).toBe(true);
  expect(at('Robes')).toEqual([]);
  expect([...s.missing.values()]).toEqual([7]);
});

it('signale ce qui manque de place, d’univers ou d’entrée', () => {
  const p = store('Robes;Textile;5000\nDivers;;4');
  const { s } = run(p);
  expect(s.missing.get('f1')).toBeGreaterThan(4000);
  expect(s.homeless).toEqual(['f2']);
  const blind = run({ ...p, items: [] }).s;
  expect(blind.lost).toBe(true);
  expect(blind.missing.get('f1')).toBe(5000);
});

describe('palettes', () => {
  const p = store('Conserves;Liquides;6\nEau;Liquides;9;oui\nBière;Liquides;8;oui\nRobes;Textile;7');
  const q = spreadFamilies(p);
  it('passe leurs faces entières en 80 cm, et elles seules', () => {
    const { s, all, at } = run(q);
    for (const n of ['Eau', 'Bière']) expect(at(n).every((c) => c.piece.pallet)).toBe(true);
    expect(s.shallow.size).toBe(0);
    for (const z of q.zones) for (const k of z.pallets) {
      const own = all.get(z.id)!.layout.pieces.flatMap((e, i) => (`${e.row}${e.side}` === k ? [s.zones.get(z.id)![i]] : []));
      expect(own.some((f) => f === 'f2' || f === 'f3')).toBe(true);
    }
    expect(q.zones.find((z) => z.id === 'z3')!.pallets).toEqual([]);
  });
  it('les balise quand la face reste en 50 cm, et se relance sans rien changer', () => {
    expect([...run(p).s.shallow.values()]).toEqual([9, 8]);
    expect(spreadFamilies(q).zones).toEqual(q.zones);
  });
  it('remet en 50 cm les faces devenues inutiles', () => {
    expect(spreadFamilies({ ...q, families: q.families.map((f) => ({ ...f, pallet: false })) }).zones.flatMap((z) => z.pallets)).toEqual([]);
  });
});

it('donne aux murales la famille des gondoles voisines, dans le total demandé', () => {
  const p = store('Eau;Liquides;30;oui\nPâtes;Épicerie;30\nRobes;Textile;40', 'horizontal', true);
  const { s, walls, at } = run(p);
  const on = (id: string) => s.walls.filter((f) => f === id).length;
  expect(on('f1')).toBeGreaterThan(0);
  expect(at('Eau').length + on('f1')).toBe(30);
  expect(at('Robes').length + on('f3')).toBe(40);
  walls.forEach((w, i) => {
    if (s.walls[i] === 'f1' || s.walls[i] === 'f2') expect(w.x0).toBeLessThan(OX + 20 * M);
  });
});
