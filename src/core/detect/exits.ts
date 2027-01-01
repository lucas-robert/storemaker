import { depthFrom, dist, nearestOnPolygon, type Pt } from '../geometry.ts';
import type { Role } from '../roles.ts';
import type { Label } from './texts.ts';

export interface Exit extends Pt {
  name: string;
  /** Unités de passage, null si le plan ne le dit pas. */
  up: number | null;
  /** Ce qui reste à vérifier, vide si tout est lu sur le plan. */
  doubt: string;
}

/** Largeur de passage : 0,90 m pour 1 UP, 1,40 m pour 2, puis 0,60 m par UP. */
export const exitWidth = (up: number): number => (up <= 1 ? 0.9 : up === 2 ? 1.4 : 0.6 * up);

/**
 * Une issue se lit à son étiquette : un nombre d'unités de passage (« 4 UP »)
 * accolé à un numéro (« H6 »). Seules celles qui bordent la surface de vente comptent.
 */
export function findExits(list: Label[], roles: Role[], metresPerUnit: number, zone: Pt[]): Exit[] {
  const u = 1 / metresPerUnit;
  const near = (l: Pt) => depthFrom(zone, l) < 5 * u;
  // Une étiquette est souvent recopiée au même endroit dans plusieurs calques : une seule compte.
  const once = (l: Label[]) =>
    [...l]
      .sort((a, b) => Number(roles[b.layer] === 'issue') - Number(roles[a.layer] === 'issue'))
      .filter((x, i, all) => !all.slice(0, i).some((y) => y.text === x.text && dist(x, y) < x.size));
  const ups = once(list.filter((l) => /^\d{1,2}\s*UP$/i.test(l.text) && near(l)));
  const codes = once(list.filter((l) => /^[A-Z]\d{1,2}$/.test(l.text) && near(l)));
  const read = (l: Label) => parseInt(l.text, 10);
  const out: (Exit & { rank: number })[] = [];

  const tagged = new Map<Label, Label[]>();
  for (const up of ups) {
    const code = codes
      .filter((c) => dist(c, up) < Math.min(6 * u, 4 * up.size) && Math.abs(c.size - up.size) < 0.6 * up.size)
      .sort((a, b) => dist(a, up) - dist(b, up))[0];
    const rank = roles[up.layer] === 'issue' ? 0 : 1;
    if (code) tagged.set(code, [...(tagged.get(code) ?? []), up]);
    else out.push({ ...nearestOnPolygon(zone, up), name: '', up: read(up), doubt: 'Issue sans numéro sur le plan', rank });
  }
  for (const [code, list] of tagged) {
    // « 4 UP, H1, 4 UP » : un numéro pour deux portes voisines.
    const total = list.reduce((n, l) => n + read(l), 0);
    out.push({
      ...nearestOnPolygon(zone, code),
      name: code.text,
      up: total,
      doubt: list.length > 1 ? `${list.length} portes lues pour ce numéro, ${total} UP en tout` : '',
      rank: roles[code.layer] === 'issue' ? 0 : 1,
    });
  }

  out.sort((a, b) => a.rank - b.rank || (a.name ? 0 : 1) - (b.name ? 0 : 1));
  const kept: Exit[] = [];
  for (const { rank: _, ...e } of out) {
    const twin = kept.find((k) => dist(k, e) < 4 * u && (!e.name || !k.name || k.name === e.name));
    if (twin) {
      if (twin.up !== e.up && e.name === twin.name) twin.doubt = `Deux largeurs lues : ${twin.up} UP et ${e.up} UP`;
      continue;
    }
    kept.push(e);
  }
  return kept;
}
