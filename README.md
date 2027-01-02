# Storemaker

Outil personnel pour se projeter dans l'implantation d'un magasin à partir du plan de l'architecte.
Tout se passe dans le navigateur : pas de compte, pas de serveur, le plan reste sur l'ordinateur.

## Où on en est

1. **Lire et valider le plan** : fait.
2. **Calepiner une zone** : fait.
3. Ajuster et alerter : à venir.
4. Répartir les familles : fait.
5. Exporter en PDF coté et DXF : à venir.

Les règles d'implantation sont dans [docs/regles-implantation.md](docs/regles-implantation.md).

## Utiliser l'outil

En ligne : <https://lucas-robert.github.io/storemaker/>. Chaque fusion sur `main` met la page à jour.
Elle est publique, mais les plans ouverts restent sur l'ordinateur.

1. Ouvre un plan PDF exporté d'un logiciel de dessin. Un plan scanné n'est pas lisible.
2. Contrôle l'échelle sur une cote connue.
3. Masque les calques inutiles, ou corrige leur rôle.
4. Tranche chaque point rouge. Le contour se retouche point par point, un poteau ajouté s'aimante sur les files. L'implantation reste verrouillée tant qu'il en reste un.
5. Garde, retire ou refuse les gondoles murales proposées le long du contour.
6. Place l'allée centrale face à l'entrée, trace les allées principales, puis les zones à remplir, et nomme-les. Les angles s'aimantent sur les meubles et les gondoles posées (Alt pour l'éviter).
7. Règle le sens, les allées et les faces en palettes de chaque zone.
8. Donne le nombre de familles et remplis la liste, ou importe un CSV (`Famille;Univers;Éléments;Palettes`, modèle à télécharger dans l'outil). Le total se compare aux éléments posés.
   Lance ensuite la répartition : chaque famille prend sa place et sa couleur. Une zone nommée comme un univers (« Épicerie ») lui est réservée.
9. Exporte le plan, ses zones et ses familles : le fichier `.storemaker` se rouvre sur un autre ordinateur, sans le PDF.

## Développer

```sh
npm install
npm run dev     # page de développement
npm test        # tests
npm run build   # dist/index.html, une page autonome qui s'ouvre d'un double-clic
```

| Dossier | Contenu |
| --- | --- |
| `src/core` | Format interne du plan, reconnaissance, validation, fichier `.storemaker`. Ne dépend pas de l'écran. |
| `src/core/detect` | Une reconnaissance par fichier : poteaux, issues, meubles, contour, textes. |
| `src/core/layout` | Calepinage : `solve.ts` place rangées et allées, `layout.ts` applique les règles, `walls.ts` garnit les murs, `attract.ts` aimante le tracé, `zones.ts` fait le lien avec le plan. |
| `src/pdf` | Conversion d'un PDF vers le format interne. Un lecteur DWG viendra à côté. |
| `src/app` | L'écran, et le moteur qui tourne en arrière-plan. |

**Ne jamais ajouter de plan de magasin au dépôt**, ni de données qui en sont tirées. Les tests fabriquent leurs propres plans.
