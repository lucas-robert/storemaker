import { eachSegment, NONE, pathCount, type Scene } from './scene.ts';

/** Ce que l'outil fait d'un calque. */
export type Role = 'mur' | 'poteau' | 'axe' | 'issue' | 'fixe' | 'gondole' | 'fond' | 'masque';

export const ROLES: { id: Role; label: string }[] = [
  { id: 'mur', label: 'Murs' },
  { id: 'poteau', label: 'Poteaux' },
  { id: 'axe', label: 'Axes de structure' },
  { id: 'issue', label: 'Issues' },
  { id: 'fixe', label: 'Mobilier fixe' },
  { id: 'gondole', label: 'Mobilier actuel' },
  { id: 'fond', label: 'Autres tracés' },
  { id: 'masque', label: 'À masquer' },
];

/** Calques affichés sur le plan nettoyé. */
export const SHOWN: ReadonlySet<Role> = new Set<Role>(['mur', 'poteau', 'issue', 'fixe', 'fond']);

const plain = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[_\-.$]+/g, ' ');

/** Ce qui est au plafond, au sol ou dans les murs : jamais du mobilier, même quand les dimensions y ressemblent. */
const TECHNICAL =
  /elec|prise|courant|reseau|\beau|\be[pufv]t?\b|gaz|\baep\b|ventil|plomb|siphon|hotte|cfa|telecom|topograph|vegetation|vehicule|parking|voirie|vrd|personnage|exutoire|lanterneau|plafond|couverture|fondation|longrine|massif|dallage|boulon|maillage|aerien|fantome|cache|charpente|carrelage/;

/** L'ordre compte : « COTATION_GONDOLE » est une cotation, « EXISTANT LOT GO » un mur. */
const BY_NAME: [Role, RegExp][] = [
  ['masque', /cotat|\bcotes?\b|\bdim|texte|\btext\b|legende|cartouche|niveau|repere|hachur|remplissage|nom ?locaux|noms locaux|surface|defpoints|trames? (?:plot|sol)|\btraces?\b/],
  ['masque', TECHNICAL],
  ['issue', /issue|evacuation|degagement|sortie/],
  ['poteau', /poteau|pilier|column|pillar|stutz/],
  ['axe', /\baxes?\b|trame|\bfiles?\b|\bgrid\b/],
  ['gondole', /gondole(?!s caisses)|rayonnage|\brack|linea(?:ire)?\b|shelving/],
  ['fixe', /caisse|mobilier|materiel|machine|process|froid(?!e)|vitrine|sushi|poisson|boucher|bouteille|stand\b|accueil/],
  ['mur', /\bmurs?\b|cloison|parois?\b|bardage|\bgo\b|gros oeuvre|facade|\bwall|menuiserie|porte|escalier|panneau|placo/],
];

export function roleByName(name: string): Role {
  const n = plain(name);
  for (const [role, re] of BY_NAME) if (re.test(n)) return role;
  return 'fond';
}

/** Largeurs courantes d'un élément de gondole, en mètres. */
const MODULES = [1, 1.25, 1.33];

/**
 * Propose un rôle par calque, d'après son nom puis son contenu : un calque
 * où la largeur d'un élément de gondole revient des centaines de fois est du mobilier,
 * quel que soit son nom.
 */
export function guessRoles(s: Scene, metresPerUnit: number): Role[] {
  const roles = s.layers.map((l) => roleByName(l.name));
  const hits = new Uint32Array(s.layers.length * MODULES.length);
  for (let i = 0; i < pathCount(s); i++) {
    if (s.stroke[i] === NONE && s.fill[i] === NONE) continue;
    eachSegment(s, i, (ax, ay, bx, by) => {
      const d = Math.hypot(bx - ax, by - ay) * metresPerUnit;
      for (let k = 0; k < MODULES.length; k++) {
        if (Math.abs(d - MODULES[k]) < 0.012) hits[s.layer[i] * MODULES.length + k]++;
      }
    });
  }
  return roles.map((r, i) => {
    if (r === 'poteau' || r === 'issue' || r === 'axe' || (r === 'masque' && TECHNICAL.test(plain(s.layers[i].name)))) return r;
    const best = Math.max(...MODULES.map((_, k) => hits[i * MODULES.length + k]));
    return best >= 300 ? 'gondole' : r;
  });
}

/**
 * Calques de cotes ou de tracés divers où du mobilier est aussi dessiné : l'agenceur y pose
 * souvent ses meubles froids, en gris ou en noir, à côté des cotes en couleur.
 */
export const holdsFurniture = (name: string): boolean => /cotat|\bcotes?\b|\btraces?\b/.test(plain(name)) && !TECHNICAL.test(plain(name));
