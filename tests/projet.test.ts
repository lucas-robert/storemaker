import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { exitWidth } from '../src/core/detect/exits.ts';
import { FileError, load, save } from '../src/core/file.ts';
import { add, confirm, doubts, isValidated, place, remove, setOutline, setScale } from '../src/core/project.ts';
import { openPlan } from '../src/core/readPlan.ts';
import { shop } from './plan.ts';

const scene = shop();
const p = openPlan(scene, 'essai');

describe('validation', () => {
  it('reste verrouillée jusqu’au dernier point rouge', () => {
    let q = p;
    const todo = doubts(q);
    expect(todo.map((d) => d.id)).toEqual(expect.arrayContaining(['echelle', 'contour']));
    for (const d of todo) {
      expect(isValidated(q)).toBe(false);
      q = confirm(q, d.id);
    }
    expect(doubts(q)).toEqual([]);
    expect(isValidated(q)).toBe(true);
  });

  it('accepte de supprimer ou de corriger un point', () => {
    const post = p.items.find((i) => i.kind === 'poteau' && i.doubt)!;
    expect(doubts(remove(p, post.id)).some((d) => d.id === post.id)).toBe(false);
    const moved = place(p, post.id, { x0: post.x1, y0: post.y1, x1: post.x0, y1: post.y0 });
    expect(moved.items.find((i) => i.id === post.id)).toMatchObject({ x0: post.x0, y1: post.y1, doubt: '' });
  });

  it('refuse de valider un contour absent', () => {
    const none = setOutline(p, []);
    expect(isValidated(confirm(none, 'contour'))).toBe(false);
  });

  it('redemande la validation quand le contour change', () => {
    const ok = confirm(p, 'contour');
    expect(setOutline(ok, ok.outline.slice(1)).outlineOk).toBe(false);
  });

  it('recalcule la surface avec l’échelle', () => {
    expect(setScale(p, p.scale * 2, 'essai', true).outlineNote).not.toBe(p.outlineNote);
  });

  it('donne un identifiant neuf à chaque ajout', () => {
    const a = add(p, { kind: 'poteau', name: '', up: null, x0: 0, y0: 0, x1: 1, y1: 1 });
    const b = add(a.project, { kind: 'mur', name: '', up: null, x0: 0, y0: 0, x1: 1, y1: 1 });
    expect(new Set(b.project.items.map((i) => i.id)).size).toBe(p.items.length + 2);
  });
});

it('convertit les unités de passage en largeur', () => {
  expect([1, 2, 3, 4].map(exitWidth).map((w) => Math.round(w * 100))).toEqual([90, 140, 180, 240]);
});

describe('fichier .storemaker', () => {
  it('rouvre exactement le même travail', () => {
    const q = confirm(confirm(p, 'echelle'), p.items.find((i) => i.doubt)!.id);
    const back = load(save(q, scene));
    expect(back.project).toEqual(q);
    expect(back.scene.cmds).toEqual(scene.cmds);
    expect(back.scene.coordStart).toEqual(scene.coordStart);
    expect(back.scene.stroke).toEqual(scene.stroke);
    expect(back.scene.texts).toEqual(scene.texts);
    for (let i = 0; i < scene.coords.length; i++) expect(Math.abs(back.scene.coords[i] - scene.coords[i])).toBeLessThan(0.002);
  });

  it('refuse un fichier étranger, abîmé ou trop récent', () => {
    expect(() => load(new Uint8Array([1, 2, 3]))).toThrow(FileError);
    expect(() => load(zipSync({ 'a.txt': strToU8('a') }))).toThrow(FileError);
    const head = (v: object) => zipSync({ 'projet.json': strToU8(JSON.stringify(v)) });
    expect(() => load(head({ format: 'storemaker', version: 99 }))).toThrow(/plus récente/);
    expect(() => load(head({ format: 'storemaker', version: 1, scene: {} }))).toThrow(/incomplet/);
  });
});
