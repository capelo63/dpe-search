# Base officielle des codes postaux (La Poste)

Fichier : `data/019HexaSmal.csv` (« Base officielle des codes postaux », jeu « HexaSmal » de La Poste, publié sur data.gouv.fr).

- Encodage ISO-8859-1 (latin1), séparateur `;`, colonnes `Code_commune_INSEE`, `Nom_de_la_commune`, `Code_postal`, `Libellé_d_acheminement`, `Ligne_5`.
- 39 192 lignes ; 35 511 couples INSEE + code postal après dédoublonnage (la colonne `Ligne_5` — lieux-dits — crée des doublons) ; 6 328 codes postaux ; 35 007 communes. 4 205 codes postaux couvrent plusieurs communes (ex. 77700 : 5 communes, 46100 : 22).
- Pas d'accents ni de tirets dans les noms (« ST FELIX ») : les libellés d'affichage sont reconstitués au mieux (`lib/communes-text.ts`) mais les accents ne sont pas restitués.
- Les INSEE de Paris (75101-75120), Lyon (69381-69389) et Marseille (13201-13216) sont déjà ceux des arrondissements : ils sont conservés tels quels (ce sont aussi ceux de l'ADEME et de la BDNB).
- Le fichier ne contient pas de coordonnées : le centre d'un code postal n'est pas disponible (la carte se cadre sur les adresses trouvées).

## Génération de `lib/communes-data.json`

```bash
npx tsx scripts/build-communes.ts
```

Le CSV n'est jamais embarqué : seul le JSON compact (`[codePostal, insee, libellé]`, ~1,2 Mo) l'est, et seulement côté serveur (`lib/communes.ts` n'est importé par aucun composant client ; le parcours actuel n'utilise que `lib/arrondissements.ts`). La clé de recherche normalisée (`normalizeSearch` : minuscules, sans accents, tirets en espaces, « st » → « saint ») est calculée au chargement à partir du libellé.

## Licence

**À confirmer sur data.gouv.fr** (je n'ai pas pu consulter la fiche du jeu depuis cet environnement : les sites de La Poste et de data.gouv.fr ne sont pas joignables). À ma connaissance, ce jeu est publié sous **Licence Ouverte / Open Licence (Etalab) version 2.0** ; si c'est bien le cas, la réutilisation est libre, y compris commerciale, mais **l'attribution est requise** : citer la source (« La Poste — Base officielle des codes postaux ») et la date de dernière mise à jour du jeu. Une telle mention irait naturellement dans la liste des sources du pied de page / des mentions légales (`SOURCES_NOTICE`, `lib/legal.ts`) ; elle n'a pas été ajoutée ici pour ne rien changer de visible avant confirmation de la licence.
