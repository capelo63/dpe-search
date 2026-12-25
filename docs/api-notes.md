# Notes API externes — vérifié le 2026-08-15

Vérification effectuée via `curl` en session Claude Code online, avant tout code. Objectif : confirmer les 3 endpoints du plan (BAN, ADEME DPE-Existant, BDNB), leurs paramètres de filtrage, et les champs exacts à mapper vers `dpe_search_query` / `dpe_candidate`.

**User-Agent applicatif** : tous les appels (ADEME comme BDNB) doivent utiliser `dpe-search/0.1 (+contact: contact@whereislebien.fr)` — identifiable et contactable en cas de souci côté fournisseur, plutôt qu'un UA générique. Mis à jour dans tous les exemples ci-dessous.

---

## 0. IGN Plan v2 (Géoplateforme) — piège de schéma de tuiles

Vérifié pendant l'intégration MapLibre (`components/CarteCandidats.tsx`) : malgré le chemin d'URL `/tms/1.0.0/GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2/{z}/{x}/{y}.png`, qui suggère la convention OGC TMS (axe Y inversé, origine en bas), **l'endpoint sert en réalité des tuiles en schéma XYZ standard** (même convention que Google/OSM/MapLibre par défaut).

Test direct :

```bash
# Y "XYZ standard" (non inversé) pour Marseille, z=13 -> 200, vraie tuile PNG
curl "https://data.geopf.fr/tms/1.0.0/GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2/13/4218/2999.png"
# Y "TMS inversé" (2^13 - 1 - 2999 = 5192) pour la même tuile -> 404 systématique
curl "https://data.geopf.fr/tms/1.0.0/GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2/13/4218/5192.png"
```

**Conséquence** : ne **pas** passer `scheme: 'tms'` sur la source raster MapLibre (comportement par défaut `'xyz'` correct). Avec `scheme: 'tms'`, la carte reste vide dès qu'on dépasse le zoom ~8-9 (tous les Y demandés tombent hors de la zone couverte) — confirmé en testant les deux configurations.

---

## 1. BAN — Base Adresse Nationale

Conforme au plan, aucune surprise.

```bash
curl -sS "https://api-adresse.data.gouv.fr/search/?q=rue+de+la+republique&limit=1&postcode=13001"
```

Réponse (200, GeoJSON) :

```json
{
  "type": "FeatureCollection",
  "features": [{
    "type": "Feature",
    "geometry": { "type": "Point", "coordinates": [5.373061, 43.297837] },
    "properties": {
      "label": "Rue de la republique 13001 Marseille",
      "score": 0.9658,
      "id": "13201_7849",
      "banId": "42a9f651-f944-4b0d-9b9c-084058e34aca",
      "name": "Rue de la republique",
      "postcode": "13001",
      "citycode": "13201",
      "city": "Marseille",
      "district": "Marseille 1er Arrondissement",
      "type": "street"
    }
  }],
  "query": "rue de la republique"
}
```

- Coordonnées : `features[0].geometry.coordinates` → `[lon, lat]`.
- Adresse normalisée : `properties.label`.
- `citycode` (code INSEE, ex. `13201` pour Marseille 1er) est utile pour croiser avec BDNB (`code_commune_insee`).
- Pas de clé requise, pas de rate-limit documenté observé sur un usage ponctuel.

---

## 2. ADEME DPE-Existant — data.ademe.fr (OpenDataSoft / data-fair)

### Dataset

- Nom : **DPE Logements existants (depuis juillet 2021)**
- Slug/id à utiliser dans l'URL : **`dpe03existant`** (id interne `meg-83tjwtg8dyz4vv7h1dqe`, mais le slug fonctionne directement et est plus lisible)
- 15 301 407 lignes, public, aucune clé requise.
- Endpoint confirmé :
  ```
  GET https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines
  ```

### ⚠️ Piège : `User-Agent` requis

Sans en-tête `User-Agent`, l'API renvoie **403 Forbidden** (WAF nginx devant data-fair). Toujours envoyer un UA explicite et identifiable : `dpe-search/0.1 (+contact: contact@whereislebien.fr)`.

### ✅ Mise à jour (décembre 2026) : `code_postal_ban` n'est PLUS bloqué par le WAF

Revérifié en lecture seule : `qs=code_postal_ban:75015` renvoie **200** (97 341 lignes), de même `69003` (37 978), `46100` (3 654), `77700` (7 747), `13005` (16 856 = exactement `code_insee_ban:13205`). Le filtre principal de `lib/ademe.ts` est donc `code_postal_ban` (un `OR` par code postal, 5 au plus). Le blocage ci-dessous est conservé pour mémoire : **si le pare-feu le rétablit (403)**, `searchDpeDetailed` rebascule automatiquement sur `code_insee_ban` avec les communes de la table La Poste (`lib/communes.ts`) et écarte ensuite les lignes d'autres codes postaux (`usedInseeFallback`). Les INSEE de Paris, Lyon et Marseille sont ceux des arrondissements (75101-75120, 69381-69389, 13201-13216), côté ADEME comme côté BDNB.

### (Historique) Piège découvert : le champ `code_postal_ban` était bloqué par le WAF dans `qs`

Le paramètre `qs` (syntaxe Lucene, ex. `champ:valeur AND champ2:valeur2`) est bien celui à utiliser pour filtrer (le filtre "par colonnes" simple `?champ=valeur` n'existe pas côté data-fair — testé, ignoré silencieusement avec un `hint`).

Mais **toute requête `qs` contenant `code_postal_ban:<valeur>` renvoie systématiquement 403**, quelle que soit la valeur (`13001`, `13002`, `75001` testés → tous 403), alors que `etiquette_dpe:D`, `numero_dpe:123`, `code_insee_ban:13201` fonctionnent (200). Cause probable : règle WAF spécifique sur ce nom de champ (pas un problème de syntaxe ni de rate-limit — confirmé par répétition après délai).

### (Historique) Champ de filtre retenu à l'époque : `code_insee_ban` (pas `code_postal_brut`) — aujourd'hui : repli seulement

Deux candidats de repli testés : `code_postal_brut` (CP tel que saisi par le diagnostiqueur) et `code_insee_ban` (code INSEE issu du géocodage BAN — même pipeline que `code_postal_ban`, juste pas bloqué par le WAF).

**Check de contenance sur le CP 13005 (arrondissement Marseille 5e, code INSEE `13205`)** :

| Filtre | Total |
|---|---|
| `code_postal_brut:13005` | 16 181 |
| `code_insee_ban:13205` | 15 844 |

Écart de ~2%, dans les deux sens. En creusant (`code_insee_ban:13205 AND NOT code_postal_brut:13005`, 199 lignes) :

```bash
curl -A "dpe-search/0.1 (+contact: contact@whereislebien.fr)" -G "https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines" \
  --data-urlencode "qs=code_insee_ban:13205 AND NOT code_postal_brut:13005" \
  --data-urlencode "size=5" \
  --data-urlencode "select=numero_dpe,code_postal_brut,code_postal_ban,adresse_ban,identifiant_ban"
```

→ des adresses réellement au 13005 (`code_postal_ban: "13005"`, adresse BAN cohérente, ex. `"34 Rue madon 13005 Marseille"`) où le diagnostiqueur a saisi un `code_postal_brut` **voisin plausible mais faux** (`13004`, `13006`, `13001`) — confusion de bord d'arrondissement, pas une faute de frappe grossière type `13OO5`. Filtrer sur `code_postal_brut` aurait fait perdre ces ~200 candidats légitimes rien que sur cet arrondissement.

**`code_insee_ban` est donc le filtre retenu** : il vient du même géocodage BAN fiable que `code_postal_ban`, n'est pas bloqué par le WAF, et correspond exactement au `code_commune_insee` qu'on doit de toute façon calculer pour interroger BDNB (voir plus bas : l'INSEE de la BDNB est le préfixe de `identifiant_ban`) — un seul mapping CP→INSEE sert aux deux APIs.

```bash
curl -A "dpe-search/0.1 (+contact: contact@whereislebien.fr)" -G "https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines" \
  --data-urlencode "qs=code_insee_ban:13201 AND etiquette_dpe:D AND etiquette_ges:D" \
  --data-urlencode "size=20" \
  --data-urlencode "select=numero_dpe,etiquette_dpe,etiquette_ges,adresse_ban,identifiant_ban,conso_5_usages_par_m2_ep,emission_ges_5_usages_par_m2,date_etablissement_dpe,surface_habitable_logement,type_batiment,numero_etage_appartement,nombre_appartement,nombre_niveau_immeuble,_geopoint"
```

→ 200, résultats cohérents pour CP/arrondissement 13001 (`code_insee_ban:13201`) / DPE D / GES D.

### (Historique, ne correspond plus au code) Stratégie de recherche : repli sur tout Marseille si 0 résultat sur l'arrondissement exact

> **Ce repli n'existe plus.** `lib/ademe.ts` fait UNE requête paginée sur les codes postaux demandés, sans élargissement automatique ; « Tout Marseille » est une case que l'utilisateur coche (16 codes postaux). Pagination : `size=2000` et suivi du lien `next` (curseur `after` de data-fair) jusqu'à 6 000 lignes (`MAX_ADEME_ROWS`) ; au-delà, la liste est tronquée et l'interface l'annonce.

Confirmé par le test end-to-end (`scripts/e2e-test.ts`, voir aussi ce script pour le détail) : le CP affiché sur une annonce (zone de distribution postale) et le `code_insee_ban` (secteur électoral issu du géocodage BAN) peuvent diverger près d'une frontière d'arrondissement — cf. le check de contenance ci-dessus. Sur le cas réel testé (CP 13005, signature exacte), 0 résultat dans `code_insee_ban:13205` mais **1 résultat exact en élargissant aux 16 arrondissements de Marseille** (le bâtiment était en réalité `code_insee_ban:13204`).

**Stratégie retenue pour `/lib/ademe.ts`** : chercher d'abord sur l'arrondissement déduit du CP saisi ; si 0 résultat après filtrage contexte, élargir automatiquement aux 16 CP Marseille (`(code_insee_ban:13201 OR ... OR code_insee_ban:13216)`) plutôt que de conclure à un échec — toujours dans le périmètre V0, pas de géocodage/bbox nécessaire, juste 16 clauses `OR` en plus.

⚠️ Le paramètre `size` doit être généreux (`200` au moins) sur cette requête élargie : sur signature exacte + tout Marseille, on a observé 62 lignes, largement au-dessus du défaut de pagination si non précisé.

### Filtres numériques (plages conso/émission)

Syntaxe range Lucene confirmée fonctionnelle :

```
qs=code_insee_ban:13201 AND etiquette_dpe:D AND conso_5_usages_par_m2_ep:[160 TO 170]
```

→ 200, résultats cohérents.

### « 500 / 57014 : canceling statement due to statement timeout » (observé en production, décembre 2026)

La base de la BDNB coupe ses requêtes lentes (`500`, corps `{"code":"57014", … "canceling statement due to statement timeout"}`) : **c'est une panne temporaire côté BDNB, pas une erreur de notre requête**. Cas relevé dans les journaux : `63113_2605_00002` (2 boulevard Lavoisier, Clermont-Ferrand), alors que la même requête rejouée à la main répond 200 en 2,6 à 8 s (la charge varie).

Comportement de `lib/bdnb.ts` :
- **500 avec le code 57014** : jusqu'à **2 nouveaux essais** (3 appels au plus) avec une attente courte (1 à 2 s), seulement tant que le budget `BDNB_BUDGET_MS` (40 s) n'est pas épuisé ; chaque requête est plafonnée pour que l'ensemble reste sous le `maxDuration` de la route (60 s). Après les essais : échec « réessaie », jamais « absent », rien d'enregistré ni mis en cache.
- Les autres 5xx, un délai dépassé : un seul essai, échec « réessaie ». `429` : nouvel essai espacé (`Retry-After`), puis arrêt. 4xx autre que 408 et 429 : « pas de données de bâtiment » (refus, rien d'enregistré).

**Requête allégée (deux requêtes ciblées au lieu de la vue large).** Avant : `batiment_groupe_complet?code_commune_insee=eq.<insee>&cle_interop_adr_principale_ban=eq.<clé>`. Après :
1. `rel_batiment_groupe_adresse?cle_interop_adr=eq.<clé>&select=batiment_groupe_id` (table de liaison, indexée sur la clé d'adresse : ~0,4 à 0,7 s) ;
2. `batiment_groupe_complet?batiment_groupe_id=in.(<ids>)&cle_interop_adr_principale_ban=eq.<clé>&select=<champs utilisés>` (~0,4 à 0,9 s).

Le filtre sur l'adresse **principale** est conservé à l'étape 2 : sans lui, une adresse rattachée à un bâtiment dont elle n'est pas l'adresse principale en renverrait les données (20 rue de Bagnolet, Paris 20e → bâtiment du 64 rue Planchat). Mêmes résultats qu'avant sur les quatre adresses testées. Le code INSEE n'est plus envoyé.

Mesures (lecture seule, UA générique, 2 passages chacun ; « avant » = requête unique, « après » = les deux requêtes) :

| Adresse (clé) | Avant | Après | Résultat |
|---|---|---|---|
| 2 boulevard Lavoisier, Clermont-Ferrand (`63113_2605_00002`) | 2,6 s ; 2,8 s (8,3 s au premier appel) | 1,3 s ; 0,6 s | trouvé (1974, 5 niveaux, 13 logements) |
| 20 rue de Bagnolet, Paris 20e (`75120_0626_00020`) | 2,3 s ; 1,0 s | 0,4 s ; 0,4 s | absent (adresse non principale), identique |
| 10 cours Lafayette, Lyon 3e (`69383_4095_00010`) | 2,1 s ; 1,0 s | 0,4 s ; 0,4 s | trouvé (1943, 7 niveaux, 11 logements) |
| 1 place de l'Hôtel de Ville, Ambert (`63003_1090_00001`) | 2,3 s ; 0,8 s | 0,4 s ; 0,4 s | trouvé (1955, 4 niveaux, 4 logements) |

⚠️ **Coût en quota** de cette étape : deux requêtes HTTP par bâtiment au lieu d'une, soit jusqu'à 50 requêtes pour un « Affiner » (25 bâtiments au plus). Réglé par le regroupement des clés ci-dessous.

### Regroupement des clés : « Affiner » en lots (décembre 2026)

`lib/bdnb.ts::enrichBatch` interroge un **lot** de clés d'adresse avec les mêmes deux requêtes, filtres `in.(…)` :
1. `rel_batiment_groupe_adresse?cle_interop_adr=in.(k1,k2,…)&select=cle_interop_adr,batiment_groupe_id&order=cle_interop_adr,batiment_groupe_id` ;
2. `batiment_groupe_complet?batiment_groupe_id=in.(ids)&cle_interop_adr_principale_ban=in.(k1,k2,…)&select=<champs utilisés>,cle_interop_adr_principale_ban&order=batiment_groupe_id` (le filtre sur l'adresse principale est conservé ; la clé renvoyée sert à répartir les lignes par adresse).

⚠️ **Piège découvert à la mesure : l'API BDNB plafonne chaque réponse à 10 lignes** (en-tête `x-max-items-per-call: 10`, `content-range: 0-9/*`). `limit=100` et `Range: 0-99` sont ignorés ; au-delà de 10 lignes la réponse est **tronquée sans erreur** (40 clés d'un coup : 10 liens seulement, 7 à 9 lignes de données). Il faut donc **paginer** par `&offset=10`, `&offset=20`… (vérifié : `content-range: 10-19/*`) avec un **`order=` stable** (sans tri, les pages peuvent sauter ou répéter des lignes). `getAllPages` lit les pages tant qu'une page est pleine (10 lignes), 10 pages au plus. Une adresse peut avoir plusieurs bâtiments : il y a plus de liens que de clés (25 clés réelles de Clermont-Ferrand : 32 liens, 27 lignes de données, 23 clés avec un bâtiment).

**Taille de lot.** Taille d'URL : aucune limite atteinte (40 clés : 810 octets pour la liaison, 1 240 pour les données, HTTP 200 ; 25 clés : 703 octets au plus). Temps par requête : 0,5 à 0,9 s, indépendant du nombre de clés (1 à 40). La vraie contrainte est le plafond de 10 lignes : plus le lot est grand, plus il y a de pages. Mesure sur les mêmes 25 clés réelles, lots séquentiels : 4 clés/lot = 14 requêtes ; **5 = 10** ; 8 = 12 ; 10 = 10 (mais un lot en échec en emporte 10). **Lot retenu : 5 clés** (`BDNB_BATCH_SIZE`) : 2 requêtes par lot dans le cas courant, et un lot en échec ne touche que 5 adresses. Les lots partent en parallèle (5 à la fois) dans le budget de 40 s.

Mesures « Affiner » sur 25 clés réelles (lecture seule, UA générique, 5 requêtes en parallèle, mêmes 27 lignes obtenues) :

| | Requêtes HTTP | Temps |
|---|---|---|
| Avant (2 requêtes par clé) | 50 | 5,3 s |
| Après (5 lots de 5) | 10 | 1,0 s |

Nombre de requêtes par « Affiner » : **2 par lot** + 1 par page supplémentaire (plus de 10 liens ou de 10 lignes dans un lot), soit en général **10 pour 25 bâtiments** (au lieu de 50), 2 pour 1 à 5 bâtiments. « Voir le bâtiment » (1 clé) : 2 requêtes. Quota de l'offre Open relevé dans les en-têtes : `x-quota-limit: 10000` (mensuel), `x-rate-limit-limit: 120` (par minute) ; chaque page compte pour une requête. `requests` (réponse de la route) = requêtes HTTP réellement envoyées, essais et pages compris.

Comportement par lot : un lot qui échoue (57014 après 2 nouveaux essais, 5xx, délai) rend « échec » pour **ses clés seulement** (« réessaie », rien d'enregistré ni mis en cache) ; les autres lots sont affichés et enregistrés. Un 4xx hors 408/429 sur un lot est repris clé par clé (seule la clé fautive est « refusée »). Un 429 persistant arrête les lots restants. Un lot sans lien d'adresse n'envoie que la requête de liaison. Les clés en double sont dédoublonnées ; le cache (par clé de bâtiment, 24 h, absences comprises) est inchangé : un bâtiment déjà trouvé n'est jamais redemandé.

### Champs confirmés à mapper

| Usage | Champ ADEME |
|---|---|
| Étiquette DPE | `etiquette_dpe` |
| Étiquette GES | `etiquette_ges` |
| Conso EP (kWh/m²/an) | `conso_5_usages_par_m2_ep` |
| Émission GES (kgCO2/m²/an) | `emission_ges_5_usages_par_m2` |
| CP/arrondissement (filtre) | `code_insee_ban` (⚠️ pas `code_postal_ban`, bloqué par le WAF ; pas `code_postal_brut` non plus, saisie diagnostiqueur peu fiable — voir check de contenance ci-dessus) |
| CP (affichage) | `code_postal_ban` (lisible directement dans les résultats, seul le *filtre* WAF pose problème) |
| Adresse normalisée | `adresse_ban` |
| Clé de jointure BAN/BDNB | `identifiant_ban` (format `13201_9601_00017`, identique à `cle_interop_adr_principale_ban` côté BDNB — **clé de jointure directe**) |
| N° DPE | `numero_dpe` |
| Date DPE | `date_etablissement_dpe` |
| Surface | `surface_habitable_logement` |
| Type bâtiment | `type_batiment` |
| Étage | `numero_etage_appartement` |
| Nb lots (proxy) | `nombre_appartement` |
| Nb niveaux immeuble | `nombre_niveau_immeuble` |
| Géolocalisation | `_geopoint` (`"lat,lon"` string) |
| Géocodage BAN (Lambert-93) | `coordonnee_cartographique_x_ban`, `coordonnee_cartographique_y_ban`, `score_ban` |

**Piège : `_geopoint` est toujours rempli, même sans géocodage.** Les lignes dont l'adresse n'a pas été géocodée portent `coordonnee_cartographique_x_ban = coordonnee_cartographique_y_ban = 0` (et `score_ban = 0`, pas de `identifiant_ban` ni de numéro) ; leur `_geopoint` est la reprojection de Lambert (0, 0) : `"-5.98385630920877,-1.363081210117898"`, en plein golfe de Guinée. Mesuré le 17/12/2026 sur 2 000 lignes de 63000 : 82 lignes (4 %), toutes dans ce cas, toutes hors de France. `normalizeAdemeLine` les ramène à « pas de position » (`lib/geo-france.ts`).

`identifiant_ban` étant identique en format à `cle_interop_adr_principale_ban` de BDNB, c'est la clé de jointure à privilégier pour l'enrichissement (plus fiable qu'un géocodage BAN redondant, cf. point d'attention normalisation adresses du brief).

---

## 3. BDNB — Base de Données Nationale des Bâtiments

L'URL `bdnb.io` (ancienne doc citée dans le brief) a changé : l'API REST est maintenant sur **`api.bdnb.io`**, catalogue/portail sur `api-portail.bdnb.io`.

### Offre retenue : **API Open**

- Gratuite, **sans authentification**, en licence ouverte.
- Quota : 10 000 requêtes/mois, **120 req/min par IP** (confirmé par les en-têtes de réponse `x-rate-limit-limit: 120`, `x-rate-limit-remaining`, `x-rate-limit-reset`).
- Offres payantes (Open+/Expert) existent pour plus de volume — hors scope V0.

### Base URL confirmée

```
https://api.bdnb.io/v1/bdnb/donnees/<table>
```

Style **PostgREST** (filtres `?champ=eq.valeur`, `select=champ1,champ2`, etc. — pas de doc OpenAPI publique trouvée à un chemin standard, structure déduite du client Python officiel `bdnb-client` + tests directs).

### ⚠️ Piège : `code_commune_insee` absent de certaines tables larges

`batiment_groupe_dpe_representatif_logement`, `batiment_groupe_ffo_bat`, `batiment_groupe_bdtopo_bat` n'ont pas de colonne `code_commune_insee` filtrable directement (erreur PostgREST `42703`). C'est la vue consolidée **`batiment_groupe_complet`** qu'il faut utiliser — elle agrège tout ce dont on a besoin en un seul appel.

### Table à utiliser : `batiment_groupe_complet`

```bash
curl -A "dpe-search/0.1 (+contact: contact@whereislebien.fr)" \
  "https://api.bdnb.io/v1/bdnb/donnees/batiment_groupe_complet?code_commune_insee=eq.13201&select=batiment_groupe_id,libelle_adr_principale_ban,cle_interop_adr_principale_ban,hauteur_mean,annee_construction,nb_log,nb_niveau,classe_bilan_dpe&limit=3"
```

→ 200, exemple de résultat :

```json
{
  "batiment_groupe_id": "bdnb-bg-4QMY-PP2Z-THVX",
  "libelle_adr_principale_ban": "17 Rue vincent scotto 13001 Marseille 1er Arrondissement",
  "cle_interop_adr_principale_ban": "13201_9601_00017",
  "hauteur_mean": 23,
  "annee_construction": 1900,
  "nb_log": 6,
  "nb_niveau": 6,
  "classe_bilan_dpe": "C"
}
```

### ⚠️ Piège : timeout si on filtre sur `cle_interop_adr_principale_ban` seul

Filtrer uniquement par `cle_interop_adr_principale_ban=eq.<clé>` sur `batiment_groupe_complet` → **500 `statement timeout`** (colonne non indexée seule sur cette vue large). **Toujours combiner avec `code_commune_insee=eq.<insee>`** (indexé) en plus de la clé d'adresse — testé et rapide (< 1s) :

```bash
curl -A "dpe-search/0.1 (+contact: contact@whereislebien.fr)" \
  "https://api.bdnb.io/v1/bdnb/donnees/batiment_groupe_complet?code_commune_insee=eq.13201&cle_interop_adr_principale_ban=eq.13201_9601_00017&select=batiment_groupe_id,libelle_adr_principale_ban,hauteur_mean,annee_construction,nb_log,classe_bilan_dpe"
```

→ 200, résultat unique retourné en < 1s.

Le code INSEE Marseille se déduit du CP : arrondissement `13001` → `13201`, `13002` → `13202`, … `13016` → `13216` (16 mappings 1:1, `lib/arrondissements.ts` ; la table France entière est `lib/communes.ts`). Pour la BDNB, l'INSEE envoyé est désormais **le préfixe de `identifiant_ban`** (`33281_1530_00009` → `33281`), vérifié sans aucun écart avec `code_insee_ban` sur 55 000 lignes réelles (Paris : `75115`, pas `75056`). ⚠️ Le code commune global de Marseille (`13055`) ne fonctionne pas ici — BDNB (comme le champ `code_insee_ban` d'ADEME) raisonne au niveau **arrondissement** (secteurs électoraux, codes `13201`–`13216`), pas au niveau commune.

### Champs confirmés à mapper

| Usage | Champ BDNB (`batiment_groupe_complet`) |
|---|---|
| Hauteur moyenne bâtiment | `hauteur_mean` |
| Année de construction | `annee_construction` |
| Nb de logements (estimation géométrique) | `nb_log` |
| Nb de lots (registre copropriétés, plus fiable) | `nb_log_rnc` ⚠️ à préférer à `nb_log` pour le filtre "nb lots" — voir `scripts/e2e-test.ts` |
| Nb de niveaux | `nb_niveau` |
| DPE bâtiment (représentatif) | `classe_bilan_dpe` (peut être `null` si pas de DPE bâtiment agrégé) |
| Adresse | `libelle_adr_principale_ban` |
| Clé de jointure ADEME | `cle_interop_adr_principale_ban` ↔ `identifiant_ban` (ADEME) |
| Identifiant bâtiment | `batiment_groupe_id` |

### Stratégie d'enrichissement recommandée

1. Pour chaque candidat ADEME, on a déjà `identifiant_ban` (ex. `13201_9601_00017`) et le code postal.
2. Dériver le code INSEE Marseille depuis le CP (`13001` → `13201`, etc. — table statique, pas d'appel API).
3. Appeler `batiment_groupe_complet?code_commune_insee=eq.<insee>&cle_interop_adr_principale_ban=eq.<identifiant_ban>`.
4. Si aucun résultat (bâtiment non apparié dans BDNB, ~5-10% des cas selon la doc BDNB), laisser les champs `bdnb_*` à `null` et `bdnb_enriched_at` renseigné quand même (pour ne pas re-tenter en boucle).

Cette approche évite un géocodage BAN redondant (déjà fait par l'ADEME et la BDNB séparément) et est plus fiable que le matching adresse textuelle mentionné dans le brief.

### ⚠️ Piège découvert en prod : `nb_log` / `nb_log_rnc` / `nb_niveau` parfois décimaux, parfois aberrants

BDNB renvoie ces trois champs en `numeric` côté API, pas en entier : des valeurs comme `nb_log_rnc=19.05` ou `nb_niveau=3.0` sont courantes (arrondi bienvenu mais pas fait par l'API). Pire, un bâtiment observé en prod a renvoyé `nb_niveau=64.4` — largement au-delà de tout immeuble résidentiel marseillais plausible, probablement une extraction géométrique BDNB corrompue sur ce bâtiment précis (empreinte au sol mal détectée, hauteur mal estimée, etc.).

Conséquence en prod : insert Supabase en échec (`invalid input syntax for type integer: "64.4"`) sur une colonne entière.

**Corrigé dans `lib/bdnb.ts::normalizeBdnbLine()`** :
- `nb_log`, `nb_log_rnc`, `nb_niveau` systématiquement arrondis (`Math.round()`) avant tout usage.
- `nb_niveau` arrondi et **> 20** (plus haut que la plus haute tour d'habitation de Marseille) neutralisé en `null` avec un `console.warn` de traçabilité, plutôt que de polluer le scoring (`lib/scoring.ts`) ou l'insert Supabase avec une valeur aberrante.
- Colonnes `dpe_search_query.nb_niveau_max` et `dpe_candidate.bdnb_nb_niveau` élargies en `numeric` en base par prudence (`20260817_dpe_v0_nb_niveau_numeric.sql`) — sans conséquence fonctionnelle puisque `Math.round()` renvoie toujours un entier, simple marge de sécurité.
- Régression couverte par un test unitaire pur (pas d'appel réseau) dans `scripts/e2e-test.ts`, Phase 0.

---

## Résumé des écarts avec le plan initial

| Point du plan | Réalité vérifiée |
|---|---|
| Dataset ADEME "à confirmer" | Confirmé : slug `dpe03existant` |
| Filtre direct `code_postal_ban` dans `qs` | Bloqué par le WAF (403) à l'origine ; **de nouveau accepté (200) en décembre 2026** : filtre principal, avec repli automatique sur `code_insee_ban` (table `lib/communes.ts`) si le 403 revient |
| BDNB sur `bdnb.io`, "clé API possiblement requise" | API réelle sur `api.bdnb.io`, offre **Open gratuite sans clé**, 120 req/min |
| Endpoint BDNB par adresse | Table `batiment_groupe_complet`, filtrer par `code_commune_insee` + `cle_interop_adr_principale_ban` (pas par adresse texte) |
| Matching adresse ADEME ↔ BDNB par normalisation texte | Un identifiant commun existe (`identifiant_ban` / `cle_interop_adr_principale_ban`), pas besoin de matching flou pour la majorité des cas |

## Collision de préfixe `dpe_*` dans Supabase Teriis

Vérifié manuellement par l'utilisateur dans le SQL Editor Supabase (aucune credential Supabase n'étant disponible dans cet environnement Claude Code online) :

```sql
select table_name from information_schema.tables
where table_schema = 'public' and table_name like 'dpe_%';
```

→ `Success. No rows returned`. RAS, la migration peut être jouée telle quelle.

## Colonnes facultatives (repli d'insertion) — `POST /api/queries`

`dpe_search_query.energie_finale_kwh`, `dpe_search_query.nb_niveaux` , `dpe_candidate.ademe_conso_ef` et `dpe_candidate.ademe_portee` viennent de migrations récentes. Si une migration n'a pas été jouée, l'insertion échoue (Postgres `42703` / PostgREST `PGRST204`) et bloquait toute la recherche. `lib/optional-columns.ts` liste ces colonnes (`QUERY_OPTIONAL_COLUMNS`, `CANDIDATE_OPTIONAL_COLUMNS`) ; sur une telle erreur — désignant une de ces colonnes, jamais une autre —, la route retire **la colonne désignée** (PostgREST n'en nomme qu'une à la fois), réessaie, journalise côté serveur et renvoie `degraded: ['energieFinale']` et/ou `['nbNiveaux']` et/ou `['portee']` (201). Le client ajoute `?degraded=energie`, `?degraded=niveaux` ou `?degraded=energie,niveaux,portee` (ou une partie) à l'URL des résultats : la page affiche une note discrète par critère perdu (« L'énergie finale n'a pas pu être prise en compte… », « Le nombre de niveaux de l'immeuble n'a pas pu être pris en compte… ») ; le critère est « non vérifié ». Toute autre erreur reste une 500.


## Maisons : plusieurs bâtiments BDNB par adresse

Mesure (lecture seule, 20 clés d'adresse de maisons) : 11 clés renvoient 1 bâtiment, 4 aucun, 5 deux à quatre. Les bâtiments supplémentaires sont des annexes (garage, abri : `usage_principal_bdnb_open` nul, pas de `nb_log` ni de `nb_niveau`) à côté de la maison (`Résidentiel individuel`). `lib/bdnb.ts::pickBuilding` choisit, pour une recherche « maison », le bâtiment résidentiel individuel (le plus grand par `surface_emprise_sol` s'il y en a plusieurs), sinon un bâtiment résidentiel, sinon la plus grande emprise ; sans type de bien : le premier bâtiment résidentiel, sinon le premier.

## Limites de temps (mesurées)

- ADEME : 0,4 à 1,3 s par page de 2 000 lignes ; 3 pages au plus (6 000 lignes).
- BDNB : médiane 0,9 à 1,3 s par clé (avant le regroupement ; depuis, 0,5 à 0,9 s par requête de lot), queue à 4-5 s (premier appel) et « statement timeout » à ~10 s sur certaines clés. Chaque requête est abandonnée à 15 s ; un appel d'enrichissement (25 clés, 5 en parallèle) a un budget de 40 s (`BDNB_BUDGET_MS`), les clés restantes sont des échecs rejouables. Les routes `POST /api/queries` et `POST /api/queries/[id]/enrich` déclarent `maxDuration = 60` (plafond du plan Hobby de Vercel sans Fluid Compute ; à relever, jusqu'à 300 s, sur un plan qui le permet — non vérifié depuis ce dépôt).

## Consommation recalculée et recherche élargie

Le coefficient d'énergie primaire de l'électricité change (2,3, puis 1,9, puis 1,7 annoncé au 1er janvier 2027) : une annonce
peut afficher une valeur calculée avec un autre coefficient que la base. Les références officielles restent à vérifier sur
Légifrance avant d'être citées.

- `lib/energie-primaire.ts` : liste des coefficients, détection de celui de chaque ligne (`(EP − EF) / électricité finale + 1`),
  recalcul avec les autres. Ligne non reconnue : fenêtre de lecture habituelle seule.
- `lib/ademe.ts` : seconde lecture, seulement avec les émissions de GES, sur une plage élargie (±35 % environ), surface filtrée
  à la source. Pas de filtre de date : un diagnostic récent peut lui aussi être affiché avec un coefficient ultérieur.
  Si cette lecture échoue, les résultats directs sont rendus et l'échec est journalisé.
- `lib/scoring.ts` : `NIVEAU_MAX_CONSO_RECALCULEE` plafonne à « Possible » un candidat recalculé, hors règle d'unicité (qui ne porte que sur les correspondances directes) ; à preuves égales, la valeur
  directe passe devant.
- Recherche « maison » sans résultat : « Chercher dans tous les types » (`typeElargi`), au clic seulement ; les DPE d'immeuble
  sont alors filtrés sur leur surface totale.
- Date de fin de la base : `metric_agg` (maximum de `date_reception_dpe`), mise en cache 24 h.
