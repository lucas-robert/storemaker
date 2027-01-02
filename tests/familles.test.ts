import { describe, expect, it } from 'vitest';
import { CsvError, decodeCsv, editFamily, needs, parseCsv, readCount, removeFamily, resizeFamilies, templateFamilies, toCsv } from '../src/core/families.ts';
import { load, save } from '../src/core/file.ts';
import { openPlan } from '../src/core/readPlan.ts';
import { shop } from './plan.ts';

const scene = shop();
const p = openPlan(scene, 'essai');

describe('liste des familles', () => {
  it('suit le nombre demandé sans toucher aux familles déjà remplies', () => {
    let q = resizeFamilies(p, 3);
    expect(q.families.map((f) => f.name)).toEqual(['Famille 1', 'Famille 2', 'Famille 3']);
    q = editFamily(q, q.families[0].id, { name: ' Eau ', elements: 12, pallet: true, universe: 'liquides' });
    expect(resizeFamilies(q, 5).families[0]).toMatchObject({ name: 'Eau', elements: 12, pallet: true });
    expect(resizeFamilies(q, 1).families).toHaveLength(1);
    const less = removeFamily(q, q.families[1].id);
    const more = resizeFamilies(less, 4).families;
    expect(new Set(more.map((f) => f.id)).size).toBe(4);
    expect(new Set(more.map((f) => f.name)).size).toBe(4);
  });

  it('garde le nom d’avant quand on le vide', () => {
    const q = resizeFamilies(p, 1);
    expect(editFamily(q, q.families[0].id, { name: '  ' }).families[0].name).toBe('Famille 1');
  });

  it('additionne par univers et compte ce qui reste à remplir', () => {
    const { families } = parseCsv('Famille;Univers;Éléments;Palettes\nEau;Liquides;10;oui\nVrac;Épicerie;4;\nPâtes;epicerie;6;non\nDivers;;;');
    expect(needs(families)).toEqual({
      total: 20, pallets: 10, empty: 1,
      byUniverse: [{ label: 'Liquides', elements: 10 }, { label: 'Épicerie', elements: 10 }, { label: 'Sans univers', elements: 0 }],
    });
  });

  it('s’enregistre dans le fichier .storemaker, et rouvre ceux d’avant', () => {
    const q = resizeFamilies(p, 2);
    expect(load(save(q, scene)).project.families).toEqual(q.families);
    const { families: _, ...old } = p;
    expect(load(save(old as typeof p, scene)).project.families).toEqual([]);
  });
});

it('lit un nombre d’éléments', () => {
  expect(['12', '1 200', '1\u202f200', '12,0', '', '12,5', '-3', 'dix'].map(readCount)).toEqual([12, 1200, 1200, 12, null, undefined, undefined, undefined]);
});

describe('import CSV', () => {
  it('relit son propre export', () => {
    const list = templateFamilies().map((f, i) => ({ ...f, name: i ? f.name : 'Chien ; "chat"', elements: i || null }));
    const back = parseCsv(decodeCsv(new TextEncoder().encode(toCsv(list))));
    expect(back).toEqual({ families: list, notes: [] });
  });

  it('accepte les séparateurs et les encodages courants', () => {
    const want = [{ name: 'Épicerie salée', elements: 8 }];
    expect(parseCsv('Famille,Éléments\nÉpicerie salée,8').families).toMatchObject(want);
    expect(parseCsv('sep=;\r\nÉléments;Famille\r\n8;Épicerie salée\r\n').families).toMatchObject(want);
    expect(parseCsv('Famille\tNb éléments\nÉpicerie salée\t8').families).toMatchObject(want);
    const old = Uint8Array.from('Famille;\xc9l\xe9ments\n\xc9picerie sal\xe9e;8', (c) => c.charCodeAt(0));
    expect(parseCsv(decodeCsv(old)).families).toMatchObject(want);
  });

  it('se passe de ligne de titres, et saute un titre de tableau', () => {
    expect(parseCsv('Eau;12\nLait;8').families.map((f) => [f.name, f.elements])).toEqual([['Eau', 12], ['Lait', 8]]);
    expect(parseCsv('Eau\nLait').families.map((f) => f.name)).toEqual(['Eau', 'Lait']);
    expect(parseCsv('Familles du magasin;\n;\nFamille;Éléments\nEau;12').families).toMatchObject([{ name: 'Eau', elements: 12 }]);
  });

  it('signale ce qu’il ne comprend pas au lieu de deviner', () => {
    const { families, notes } = parseCsv('Famille;Univers;Éléments;Profondeur\nEau;Cave;12,5;80\nEau;;3;60\n;;4;\nTotal;;7;');
    expect(families).toMatchObject([{ name: 'Eau', universe: '', elements: null, pallet: true }, { name: 'Eau', elements: 3, pallet: false }]);
    expect(notes).toHaveLength(6);
    expect(notes[0]).toMatch(/^Ligne 2 \(Eau\)/);
  });

  it('refuse un fichier vide, un classeur Excel ou des colonnes inconnues', () => {
    expect(() => parseCsv(' \n')).toThrow(CsvError);
    expect(() => decodeCsv(new Uint8Array([0x50, 0x4b, 3, 4]))).toThrow(/Excel/);
    expect(() => parseCsv('Code;Désignation\nA;Eau')).toThrow(/titres/);
  });
});
