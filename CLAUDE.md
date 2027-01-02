# Storemaker

Outil web personnel : lire le plan PDF d'un magasin, le faire valider, puis y implanter des gondoles. Tout tourne dans le navigateur, sans serveur.

## À respecter

- **Dépôt public : aucune donnée de plan ni nom d'enseigne**, y compris dans les tests, les commentaires, les commits et les pull requests. `tests/plan.ts` fabrique un magasin inventé : l'étendre au besoin. Ranger les essais sur un vrai plan dans `/prive/`, ignoré par Git.
- Les règles métier sont dans `docs/regles-implantation.md`. Les lire avant de toucher à l'implantation, et les mettre à jour dans la même pull request que le code.
- Interface, commentaires, commits et documentation en français, avec le tutoiement à l'écran.
- Partir de `main`, une pull request par lot, historique linéaire : le dépôt fusionne par rebase. Chaque fusion sur `main` publie le site.

## Commandes

```sh
npm ci
npm test                              # tous les tests, quelques secondes
npx vitest run tests/lecture.test.ts  # un seul fichier
npm run typecheck
npm run build                         # dist/index.html, page autonome
```

## Code

- `src/pdf/readPdf.ts` : PDF vers `Scene`, le format interne (`src/core/scene.ts`), seul point d'entrée à refaire pour le DWG.
- `src/core/readPlan.ts` : enchaîne échelle, rôles des calques, contour, puis une reconnaissance par fichier dans `src/core/detect`.
- `src/core/visible.ts`, `raster.ts` : traits réellement visibles, sur une grille de 10 cm. Un PDF cache souvent d'anciennes versions sous des aplats blancs.
- `src/core/project.ts` : éléments du plan, points à vérifier, verrou avant implantation. `file.ts` : fichier `.storemaker`.
- `src/core/families.ts` : liste des familles, totaux, lecture et écriture du CSV.
- `src/core/layout` : calepinage d'une zone, allée centrale, culs-de-sac, gondoles murales, répartition des familles (`spread.ts`) et aimant du tracé, sans dépendance à l'écran.
- `src/app/main.ts` : panneaux et état. `view.ts` : plan, souris, dessin. `engine.worker.ts` : calculs en arrière-plan.

## Pièges

- Coordonnées en unités de page, y vers le bas ; `project.scale` donne les mètres par unité.
- Le worker doit rester au format `iife` : un worker module ne démarre pas quand la page est ouverte par double-clic.
- Le nom d'un calque ne suffit pas : du mobilier se trouve aussi sur des calques de cotes. Croiser avec la couleur, la forme et les textes.
