import { describe, expect, it } from 'vitest';
import { labels, salesArea, writtenScale } from '../src/core/detect/texts.ts';
import { furnitureLines } from '../src/core/detect/blocks.ts';
import { wallUnits } from '../src/core/detect/cold.ts';
import { findExits } from '../src/core/detect/exits.ts';
import { NONE, SceneBuilder } from '../src/core/scene.ts';
import { centre, type Pt, type Rect } from '../src/core/geometry.ts';
import type { Project } from '../src/core/project.ts';
import { dominantAngle, openPlan, readPlan } from '../src/core/readPlan.ts';
import { roleByName } from '../src/core/roles.ts';
import { postFiles, snapToFiles } from '../src/core/snap.ts';
import { M, MISSING, OX, OY, SCALE, shop } from './plan.ts';

const metres = (r: Rect): Pt => ({ x: (centre(r).x - OX) / M, y: (centre(r).y - OY) / M });
const kind = (p: Project, k: string) => p.items.filter((i) => i.kind === k);

describe('textes', () => {
  const list = labels(shop());
  it('recolle les mots découpés par le PDF', () => expect(list.map((l) => l.text)).toContain('4 UP'));
  it('lit l’échelle et la surface', () => {
    expect(writtenScale(list)).toBe(200);
    expect(salesArea(list, 90 * M)?.m2).toBe(1200);
  });
  it('ne prend pas une date ou un dosage pour une échelle', () => {
    const at = (text: string) => [{ text, x: 0, y: 0, size: 1, layer: 0 }];
    expect(writtenScale(at('01/01/2024'))).toBeNull();
    expect(writtenScale(at('11/600'))).toBeNull();
    expect(writtenScale(at('PLAN DE MASSE - 1/600°'))).toBe(600);
  });
});

describe('rôle des calques', () => {
  it.each([
    ['MURS_EXISTANTS', 'mur'],
    ['LOT_POTEAUX', 'poteau'],
    ['COTATION_GONDOLE', 'masque'],
    ['CAISSES_ET_MOBILIER', 'fixe'],
    ['01-ISSUES DE SECOURS', 'issue'],
    ['AXES_STRUCTURE', 'axe'],
    ['Layer 1', 'fond'],
  ])('%s', (name, role) => expect(roleByName(name)).toBe(role));
});

describe('lecture du plan', () => {
  const p = openPlan(shop(), 'essai');

  it('trouve l’échelle et le contour', () => {
    expect(p.scale).toBeCloseTo(SCALE, 6);
    const xs = p.outline.map((q) => (q.x - OX) / M), ys = p.outline.map((q) => (q.y - OY) / M);
    expect(Math.min(...xs)).toBeCloseTo(0, 0);
    expect(Math.max(...xs)).toBeCloseTo(40, 0);
    expect(Math.max(...ys)).toBeCloseTo(30, 0);
  });

  it('trouve les poteaux dessinés et signale le croisement vide', () => {
    const all = kind(p, 'poteau');
    expect(all).toHaveLength(20);
    const doubtful = all.filter((i) => i.doubt);
    expect(doubtful).toHaveLength(1);
    expect(metres(doubtful[0]).x).toBeCloseTo(MISSING.x, 1);
    expect(metres(doubtful[0]).y).toBeCloseTo(MISSING.y, 1);
  });

  it('retrouve sur sa file un poteau rangé dans un autre calque', () => {
    const q = openPlan(shop({ hiddenColumn: true }), 'essai');
    expect(kind(q, 'poteau')).toHaveLength(20);
    expect(kind(q, 'poteau').filter((i) => i.doubt)).toHaveLength(0);
  });

  it('trouve les poteaux sans calque dédié', () => {
    const q = openPlan(shop({ columnLayer: 'Layer 1' }), 'essai');
    expect(kind(q, 'poteau')).toHaveLength(20);
  });

  it('met en doute un poteau hors file', () => {
    const q = openPlan(shop({ stray: true }), 'essai');
    expect(kind(q, 'poteau').filter((i) => /hors de toute file/.test(i.doubt))).toHaveLength(1);
  });

  it('lit l’issue avec son numéro et sa largeur, posée sur le contour', () => {
    const [e, ...rest] = kind(p, 'issue');
    expect(rest).toHaveLength(0);
    expect(e).toMatchObject({ name: 'H2', up: 4, doubt: '' });
    expect(metres(e).x).toBeCloseTo(40, 0);
  });

  it('garde la caisse, doute du meuble froid, laisse la gondole', () => {
    const fixed = kind(p, 'fixe');
    expect(fixed.filter((i) => !i.doubt).map((i) => Math.round(metres(i).y))).toEqual([27]);
    expect(fixed.filter((i) => i.doubt).map((i) => Math.round(metres(i).x))).toEqual([5]);
  });

  it('trouve le froid dessiné sur un calque de cotes, d’un seul tenant, sans les lanterneaux', () => {
    const q = openPlan(shop({ fresh: true }), 'essai');
    const found = kind(q, 'fixe').filter((i) => i.doubt).map((i) => [i.name, ...[i.x0 - OX, i.y0 - OY, i.x1 - OX, i.y1 - OY].map((v) => Math.round(v / M))]);
    expect(found).toHaveLength(4);
    expect(found).toContainEqual(['', 4, 3, 6, 11]);
    expect(found).toContainEqual(['', 12, 22, 20, 24]);
    expect(found).toContainEqual(['Saucissons', 22, 24, 28, 25]);
    expect(found).toContainEqual(['Ilot chaud', 25, 11, 33, 19]);
  });

  it('trouve un meuble froid mural à ses portes, pas une étagère à palettes', () => {
    const q = openPlan(shop({ wall: true }), 'essai');
    const at = (i: Rect) => [i.x0 - OX, i.y0 - OY, i.x1 - OX, i.y1 - OY].map((v) => Math.round(v / M));
    const fixed = kind(q, 'fixe');
    expect(fixed.filter((i) => !i.doubt).map(at)).toContainEqual([20, 0, 28, 1]);
    expect(fixed).toHaveLength(3);
  });

  it('reconnaît un meuble mural en L à son seul contour', () => {
    const scene = shop({ wall: true });
    const zone = [[0, 0], [40, 0], [40, 30], [0, 30]].map(([x, y]) => ({ x: OX + x * M, y: OY + y * M }));
    const lines = furnitureLines(scene, SCALE, { x0: 0, y0: 0, x1: scene.width, y1: scene.height }, (i) => scene.layers[scene.layer[i]].name !== 'TEXTES');
    const found = wallUnits(lines, SCALE, zone).map((i) => [i.x0 - OX, i.y0 - OY, i.x1 - OX, i.y1 - OY].map((v) => Math.round(v / M)));
    expect(found).toEqual([[38, 18, 40, 30], [29, 28, 39, 30]]);
  });

  it('une nouvelle lecture respecte ce qui a été tranché', () => {
    const scene = shop();
    const first = openPlan(scene, 'essai');
    const doubt = first.items.find((i) => i.kind === 'poteau' && i.doubt)!;
    const gone = { ...first, items: first.items.filter((i) => i !== doubt), removed: [doubt] };
    const again = readPlan(scene, gone);
    expect(again.items.filter((i) => i.kind === 'poteau')).toHaveLength(19);
    const kept = { ...first, items: first.items.map((i) => (i === doubt ? { ...i, doubt: '', touched: true } : i)) };
    expect(readPlan(scene, kept).items.filter((i) => i.doubt && i.kind === 'poteau')).toHaveLength(0);
    expect(new Set(readPlan(scene, kept).items.map((i) => i.id)).size).toBe(readPlan(scene, kept).items.length);
  });
});

describe('aimant des files', () => {
  const post = (x: number, y: number) => ({ x0: x - 0.1, y0: y - 0.1, x1: x + 0.1, y1: y + 0.1 });
  const files = postFiles([post(0, 0), post(10, 0.1), post(20, 0), post(0, 8), post(3, 5)], 0, 1);
  it('ne retient que les files portées par deux poteaux', () => {
    expect(files.u).toEqual([0]);
    expect(files.v).toEqual([0]);
  });
  it('ramène au croisement, sur une seule file, ou laisse libre', () => {
    expect(snapToFiles(files, { x: 0.3, y: -0.4 }, 0.5).at).toEqual({ x: 0, y: 0 });
    expect(snapToFiles(files, { x: 6, y: 0.4 }, 0.5)).toMatchObject({ at: { x: 6, y: 0 }, u: null, v: 0 });
    expect(snapToFiles(files, { x: 6, y: 3 }, 0.5).at).toEqual({ x: 6, y: 3 });
  });
  it('suit un bâtiment tourné', () => {
    const a = 0.3, along = (d: number) => post(d * Math.cos(a), d * Math.sin(a));
    const { at } = snapToFiles(postFiles([along(0), along(10)], a, 1), { x: 5 * Math.cos(a) + 0.1, y: 5 * Math.sin(a) - 0.2 }, 0.5);
    expect(at.y / at.x).toBeCloseTo(Math.tan(a), 6);
  });
});

it('mesure l’orientation d’un bâtiment tourné', () => {
  const a = 0.2;
  const turned = [[0, 0], [40, 0], [40, 30], [0, 30]].map(([x, y]) => ({ x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) }));
  expect(dominantAngle(turned)).toBeCloseTo(a, 3);
  expect(dominantAngle([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }])).toBe(0);
});

describe('issues', () => {
  const zone = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }];
  const at = (text: string, x: number, y: number) => ({ text, x, y, size: 0.6, layer: 0 });
  it('additionne deux portes sous un même numéro et le signale', () => {
    const [e] = findExits([at('4 UP', 41, 14), at('H1', 41, 15), at('4 UP', 41, 16), at('4 UP', 41, 16.1)], ['issue'], 1, zone);
    expect(e).toMatchObject({ name: 'H1', up: 8 });
    expect(e.doubt).toMatch(/2 portes/);
  });
  it('signale une issue sans numéro et ignore celles qui sont loin', () => {
    const list = findExits([at('1 UP', 20, 31), at('2 UP', 20, 60)], ['issue'], 1, zone);
    expect(list).toHaveLength(1);
    expect(list[0].doubt).toMatch(/sans numéro/);
  });
});

it('ignore un texte recouvert par un aplat', () => {
  const b = new SceneBuilder(100, 100);
  const layer = b.layerOf('TEXTES');
  const text = (str: string, x: number) => b.text({ str, x, y: 50, angle: 0, size: 4, width: 10, color: 0, layer, clip: NONE });
  text('ANCIEN', 10);
  b.move(0, 30); b.line(40, 30); b.line(40, 70); b.line(0, 70); b.close();
  b.end({ stroke: NONE, fill: 0xffffff, lineWidth: 0, layer, clip: NONE });
  text('NEUF', 20);
  expect(labels(b.build()).map((l) => l.text)).toEqual(['NEUF']);
});
