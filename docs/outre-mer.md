# Couverture outre-mer

La couverture validée est la France métropolitaine ; l'outre-mer (codes postaux et INSEE 97xxx et 98xxx) est en cours de test.

- Un seul helper : `lib/outre-mer.ts` (`estOutreMer`, `zoneOutreMer`). La Corse (20xxx, 2A/2B) n'en fait pas partie.
- La BDNB ne couvre pas ces communes : elle n'est jamais interrogée pour elles (ni requête, ni limite d'affinage, ni compteur global). La réponse de `POST /api/queries/[id]/enrich` porte `territoireIndisponible: true` (« indisponible pour ce territoire », différent de « absent de la BDNB »).
- Interface : encart d'information à la saisie de la zone et sous le titre des résultats ; phrase à la place du bouton d'affinage ; phrase complémentaire quand aucun résultat. Les textes sont dans `COPY.outreMer` (`lib/copy.ts`).
- Quand aucun candidat n'a de position valide (tous territoires), une phrase remplace la carte vide (`COPY.results.mapUnavailable`).
- Règle de décompte inchangée : une recherche ne compte que si elle renvoie au moins un candidat.
