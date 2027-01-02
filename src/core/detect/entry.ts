import { depthFrom, dist, nearestOnPolygon, type Pt } from '../geometry.ts';
import type { Label } from './texts.ts';

export interface Entry extends Pt {
  doubt: string;
}

/** Ce qui trahit une entrée, du plus sûr au plus vague, et jusqu'où chercher autour du contour (m). */
const CLUES: { re: RegExp; reach: number; name: string }[] = [
  { re: /^entr[ée]es? (du |de la |des )?(magasin|hyper\w*|super\w*|client\w*|public|vente|surface)/i, reach: 8, name: 'entrée du magasin' },
  // Le portillon « sortie sans achat » borde toujours l'entrée des clients, alors qu'un simple « Entrée » peut être un sas.
  { re: /sans achats?\b/i, reach: 6, name: 'sortie sans achat' },
  { re: /^entr[ée]es?$/i, reach: 8, name: 'entrée' },
  { re: /portillons? (d['’ ])?entr[ée]e|portiques?|tourniquet/i, reach: 6, name: 'portillon' },
  { re: /^accueil( magasin| client\w*)?$/i, reach: 8, name: 'accueil' },
];

/**
 * Entrée de la surface de vente. Le plan la nomme rarement : on la déduit des mots qui
 * l'entourent, puis on la cale sur l'issue voisine, car une entrée sert aussi de sortie.
 * C'est toujours une supposition, à valider sur le plan.
 */
export function findEntry(list: Label[], metresPerUnit: number, zone: Pt[], exits: Pt[]): Entry | null {
  const u = 1 / metresPerUnit;
  for (const { re, reach, name } of CLUES) {
    const hits = list
      .filter((l) => re.test(l.text) && depthFrom(zone, l) < reach * u && dist(l, nearestOnPolygon(zone, l)) < reach * u)
      // « grille d'entrée d'air » : le mot coupé du reste n'est pas une porte.
      .filter((l) => !list.some((o) => o !== l && /\bair\b|grille/i.test(o.text) && dist(o, l) < 1.5 * u));
    if (!hits.length) continue;
    const hit = hits.sort((a, b) => dist(a, nearestOnPolygon(zone, a)) - dist(b, nearestOnPolygon(zone, b)))[0];
    const exit = exits.filter((e) => dist(e, hit) < 6 * u).sort((a, b) => dist(a, hit) - dist(b, hit))[0];
    const at = nearestOnPolygon(zone, exit ?? hit);
    return { x: at.x, y: at.y, doubt: `Entrée supposée près de « ${name} »` };
  }
  return null;
}
