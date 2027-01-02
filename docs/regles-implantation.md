# Règles d'implantation

Ce fichier liste les règles de Storemaker pour implanter des gondoles dans une surface de vente.
Il ne contient que des règles générales, aucune donnée propre à un magasin.

Chaque règle porte un état :

- **Décidé** : dit ou confirmé par Lucas.
- **À confirmer** : compris ou proposé en cours de discussion, pas encore validé tel quel.

Les longueurs sont en mètres. Quand une règle change, elle change ici en même temps que dans le code.

## 1. Le plan

| Règle | État |
| --- | --- |
| Le plan doit être validé avant toute implantation. Tant qu'il reste un point à vérifier, l'implantation est verrouillée. | Décidé |
| Les endroits douteux apparaissent en rouge sur le plan. L'utilisateur les confirme, les supprime ou les corrige. | Décidé |
| Les poteaux sont toujours alignés en file. On s'en sert pour les chercher. | Décidé |
| Un croisement de files sans poteau dessiné est signalé comme poteau supposé, à valider. | Décidé |
| Un poteau ajouté ou déplacé à la main s'aimante sur les files existantes. | Décidé |
| Autour d'un îlot de service, tout comptoir à moins de 1,70 fait partie de l'îlot : aucune allée client n'est aussi étroite. | À confirmer |
| Les meubles froids muraux se reconnaissent à leurs portes, dessinées ouvertes devant le meuble. | Décidé |
| Le plan nettoyé s'exporte dans un fichier qui se rouvre sur un autre ordinateur. | Décidé |
| Le résultat est une base de travail pour les agenceurs, rien n'est figé. | Décidé |

## 2. Périmètre et modes

| Règle | État |
| --- | --- |
| La première version implante les gondoles de la surface de vente. Caisses, froid et stands restent fixes. | Décidé |
| Deux modes d'égale importance : repartir d'une surface vidée de ses gondoles, ou modifier l'implantation actuelle. | Décidé |

## 3. Gondoles

| Règle | Valeur | État |
| --- | --- | --- |
| Largeur d'un élément de base | 1,33 | Décidé |
| Profondeur d'une face | 0,50 | Décidé |
| Profondeur d'une gondole double face | 1,00 | Décidé |
| Éléments par face avant une allée transversale | 15 au plus | Décidé |
| Toutes les profondeurs d'élément sont possibles. | | Décidé |
| Des éléments moins larges peuvent combler la fin d'une rangée. | | Décidé |
| Largeurs de ces éléments | 1,00 et 0,66 | Décidé |
| Un bout de rangée isolé compte au moins 2 éléments par face. | | À confirmer |

### Têtes de gondole

| Règle | Valeur | État |
| --- | --- | --- |
| Une tête à chaque bout de rangée, par défaut | | Décidé |
| Profondeur d'une tête | 0,50 | Décidé |
| Largeur d'une tête : celle des deux faces réunies | 1,00 en 50 + 50 | Décidé |
| Largeur avec une face palettes | 1,30 en 50 + 80 | Décidé |
| Largeur avec deux faces palettes | 1,60 en 80 + 80 | Décidé |

### Faces palettes

| Règle | État |
| --- | --- |
| Les familles posées sur palettes au sol (animalerie, hygiène papier, eau, lait, bière, etc.) prennent des éléments de 0,80 de profondeur. Elles sont signalées dans la liste des éléments par famille. | Décidé |
| Une face est toujours entièrement en 0,80, pour que rien ne ressorte dans l'allée. | Décidé |
| Une face en 0,80 non remplie est complétée avec une autre famille. | Décidé |

## 4. Poteaux

| Règle | État |
| --- | --- |
| Jamais de poteau dans une allée. C'est une règle ferme. | Décidé |
| Les rangées se calent donc sur les files de poteaux. | Décidé |
| À l'endroit du poteau, les éléments sont moins profonds. | Décidé |
| Un élément devant un poteau garde au moins 0,20 de profondeur. En dessous, un habillage le remplace. | Décidé |
| Si aucun calage ne sort tous les poteaux des allées, la zone est refusée et le poteau gênant est montré. | À confirmer |
| Un poteau proche du bord d'une zone y impose une rangée. L'allée passe alors en dehors, et l'outil le signale. | À confirmer |

## 5. Allées

Les largeurs se mesurent entre gondoles nues, porte-étiquettes non compris.

| Règle | Valeur | État |
| --- | --- | --- |
| Allée principale | 2,40 au moins (4 UP) | Décidé |
| Allée secondaire | 2,00 visés par défaut, réglables par zone ; 1,80 au moins (3 UP) | Décidé |
| Allée de pourtour, devant les murales | 2,40 | Décidé |
| Allée devant des palettes | 2,20 souhaités, 1,80 au moins | À confirmer |
| L'espace restant est réparti sur toutes les allées. | | Décidé |

Pour l'allée devant des palettes, Lucas a dit que 2,20 était « plus sympa ». C'est compris comme une cible, et non comme un minimum.

### Remplir une zone tracée à la main

| Règle | État |
| --- | --- |
| On choisit le nombre de rangées qui rapproche le plus les allées de la largeur visée, puis on les égalise. Cela remplace « le plus de rangées possible ». Deux files de poteaux peuvent donc donner des allées un peu différentes de part et d'autre. | Décidé |
| La zone comprend une allée de chaque côté des rangées (réglable). Aux bouts, les rangées vont jusqu'au bord de la zone. | À confirmer |
| Autour des murs intérieurs, des issues et des meubles fixes, on garde 1,80. | Décidé |
| Le long du contour, on garde 2,90 : 0,50 de gondole murale et 2,40 d'allée de pourtour. Si l'utilisateur refuse les murales, on garde 2,40. | À confirmer |
| Chaque zone a un nom, et un type : gondoles ou allée centrale. | Décidé |
| Une zone « allée centrale » reste vide, et les autres zones n'y entrent pas. Un poteau s'y trouvant est signalé. | À confirmer |
| Deux zones voisines gardent 1,80 entre leurs gondoles. La zone tracée en dernier s'adapte. | À confirmer |
| Les angles d'une zone s'aimantent sur le mobilier existant et sur les gondoles déjà posées. | Décidé |

## 6. Zones du magasin

| Règle | État |
| --- | --- |
| L'entrée se fait par une allée centrale de 12 m de large. | Décidé |
| L'outil repère l'entrée sur le plan pour placer l'allée centrale. L'entrée trouvée est signalée en rouge, à valider. | Décidé |
| L'allée centrale proposée va de l'entrée au pourtour d'en face, et glisse de côté pour éviter les poteaux. Si leurs files sont trop serrées pour 12 m, elle perd jusqu'à 1 m. | À confirmer |
| L'utilisateur trace les allées principales avant de remplir les zones. Elles font au moins 2,40 et restent libres. | Décidé |
| Non alimentaire à droite, alimentaire à gauche, frais au fond à gauche. | Décidé |
| Hygiène, entretien, papier et animalerie vont à droite, avec le non alimentaire. | Décidé |
| Le bébé va à gauche, côté alimentaire. | Décidé |
| Le sens des rayons du plan d'origine est gardé par défaut. L'outil peut proposer une variante. | Décidé |

## 7. Plots promotionnels

| Règle | Valeur | État |
| --- | --- | --- |
| Place | dans l'allée centrale | Décidé |
| Taille d'un plot | 1,60 × 3,60 (6 palettes) | Décidé |
| Entre deux plots, en profondeur | 1,40 au moins | Décidé |
| Passage libre en continu dans l'allée centrale, autour des plots | 2,40 au moins | Décidé |

Les 2,40 remplacent les 2,00 de passage de gauche à droite décidés auparavant.

## 8. Gondoles murales

| Règle | État |
| --- | --- |
| Profondeur de 0,50. | Décidé |
| Avant d'implanter, l'outil propose de garnir les murs. L'utilisateur accepte, refuse, ou retire un élément ou un pan. | Décidé |
| Les issues, les portes et les RIA restent dégagés : 1,00 de chaque côté d'une porte, 0,60 d'un RIA. Seuls ceux écrits sur le plan sont reconnus. | À confirmer |
| Pas de murale à moins de 2,40 face à un meuble fixe, ni devant une caisse. | À confirmer |
| Dans un angle, le mur le plus long est garni jusqu'au bout. | À confirmer |
| Les murales sont proposées en 0,50. Si leur famille demande du 0,80, elles sont balisées en rouge à la répartition. | Décidé |
| Une murale porte la même famille que les gondoles au bout desquelles elle se trouve. | Décidé |

## 9. Éléments par famille

| Règle | État |
| --- | --- |
| L'implantation part d'un nombre d'éléments de gondole par famille. | Décidé |
| L'utilisateur choisit le nombre de familles et remplit la liste, ou importe un CSV. | Décidé |
| Chaque famille a un nom, un univers, un nombre entier d'éléments, et une case « palettes » pour les éléments de 0,80. | À confirmer |
| Un import remplace toute la liste. Ce qui n'est pas compris reste vide et se signale. | À confirmer |
| Un élément moins large ou moins profond compte pour un élément dans la comparaison avec le plan. | À confirmer |
| Les familles se répartissent à la suite, de l'entrée vers le fond, dans l'ordre des univers puis de la liste. Ce qui reste libre se retrouve au bout. | À confirmer |
| Quand les rangées suivent l'allée centrale, chaque univers prend une tranche de toutes les rangées : le premier devant, le dernier au fond. Dans la tranche, les familles se suivent rangée par rangée. | Décidé |
| Dans un univers, les familles sur palettes passent d'abord, pour partager les mêmes faces en 0,80. | À confirmer |
| La répartition met en 0,80 les faces qui reçoivent des palettes, et les autres en 0,50. | À confirmer |
| Une zone qui porte le nom d'un univers lui est réservée. Les autres se remplissent selon leur côté. | À confirmer |
| Une famille sans univers n'est pas placée. Une famille qui n'a pas la place de son côté ne déborde pas de l'autre : elle est signalée. | À confirmer |
| Une murale suit la gondole la plus proche, à 6 m au plus. Au-delà, elle reste sans famille. | À confirmer |
| Les éléments muraux sont compris dans ce total. | Décidé |
| Le vrac se déclare comme une famille à part, avec son propre nombre d'éléments. | Décidé |
| Ordre des familles, de l'entrée vers le fond, à droite en entrant : textile, bazar, DPH. | Décidé |
| Ordre des familles, de l'entrée vers le fond, à gauche en entrant : liquides, épicerie, frais. | Décidé |
| Les têtes de gondole (TG) servent à la promo : elles ne comptent pas dans les familles. Le décompte les donne par univers (« 12 TG Épicerie, 8 TG DPH »), d'après le nom des zones. | Décidé |

## 10. Retouches à la main

| Règle | État |
| --- | --- |
| Quand on déplace une gondole, rien d'autre ne bouge. | Décidé |
| Une alerte apparaît si une allée devient trop étroite. | Décidé |
| Une gondole peut être verrouillée. | Décidé |
| Un bouton « Recalculer autour » réimplante le reste sans toucher à ce qui est verrouillé. | Décidé |

## 11. Alertes et sécurité

| Règle | État |
| --- | --- |
| Deux niveaux, rouge et orange. Les alertes ne bloquent rien et leurs seuils sont réglables. | À confirmer |
| Une allée en cul-de-sac est signalée en rouge. | Décidé |
| Distance maximale à parcourir jusqu'à une issue : 50 m avec le choix entre plusieurs issues, 30 m en cul-de-sac. | À confirmer |

Le principe des alertes a été proposé sans objection de Lucas, mais pas validé point par point.

**Les 50 m et 30 m sont cités de mémoire et n'ont pas été vérifiés sur le texte officiel.** Ils ne doivent pas servir à juger de la conformité d'un magasin tant que ce contrôle n'est pas fait.

Storemaker aide à se projeter. Il ne remplace ni l'avis d'un bureau de contrôle, ni celui de la commission de sécurité.
