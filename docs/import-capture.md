# Import par capture d'écran (lecture OCR dans le navigateur)

Un visiteur dépose (ou colle) une capture d'écran d'annonce ; on en lit **uniquement des chiffres** (consommation, GES, surface, étage, année, date du DPE, lieu — code postal —, type de bien) avec de l'OCR qui tourne **dans son navigateur**. Pas de clé d'API, pas de route serveur de lecture, pas de migration.

## Principes

- **L'image ne quitte jamais l'appareil** : aucun envoi de l'image, aucun stockage (ni sessionStorage, ni localStorage, ni serveur), aucun log. **Seule exception : du texte.** Quand un code postal est lu à côté de noms de commune, ces noms (lettres seules, ≤ 8 par code, ≤ 6 codes) partent vers notre propre route `GET /api/communes?verify=` pour vérification ; elle ne les journalise ni ne les enregistre (aucun `console`, aucune base). Ils figurent dans l'URL de la requête, donc potentiellement dans les journaux techniques de l'hébergeur (Vercel), comme toute requête. Elle reste en mémoire ; l'URL d'objet de l'aperçu est révoquée à la sortie du récap et le worker est terminé après la lecture.
- **On ne copie rien de l'annonce** : le schéma de sortie (`ExtractedDpeSchema`, Zod `.strict()`) ne contient que des nombres, une date, un code postal à 5 chiffres et un type (`maison` | `appartement`). Aucun texte libre (jamais un nom de commune, de quartier ou d'adresse).
- **On ne devine jamais** : valeur illisible ou hors plage = `null`, signalée « non lu » sur le récap.
- **Chaque valeur porte une fiabilité** : `ancre` (rattachée à une unité/un libellé), `repli` (déduite par position → « à vérifier »), `absent`.
- **Rien n'est enregistré sans confirmation** : l'écran « On a lu ça sur ta capture, c'est bon ? » est obligatoire avant le parcours de questions.
- Les classes A–G ne sont pas extraites ; sans conso **ni** GES (kWh et kg CO₂), aucune recherche n'est lancée (message dédié → « Changer d'image » / « Je saisis les valeurs moi-même »).

## Fonctionnement

```
image (drop / Ctrl+V sur la zone / fichier) → aperçu → pause 400 ms
  └─ lib/capture/file-check.ts   octets magiques JPEG/PNG/WebP, 15 Mo max
  └─ lib/capture/index.ts        readCapture(image, { signal, onStage }) — import dynamique d'OcrReader ; `signal` annule (worker terminé, erreur `annule` ignorée par l'accueil)
       └─ lib/capture/preprocess.ts   réduction > 6000 px, agrandissement ×2 (plafonné), niveaux de gris + contraste
       └─ lib/capture/ocr-reader.ts   Tesseract.js (worker), mots + boîtes ; 2ᵉ passe binarisée/inversée si conso ou GES manque
       └─ lib/capture/parser.ts       fonction pure : mots + boîtes → ExtractedDpe + décisions
  └─ lib/capture/to-draft.ts     ExtractedDpe → type du brouillon de recherche (`ParsedAnnonce`) + fiabilités
  └─ sessionStorage `ouestcebien:recherche-draft` (clé inchangée, rétro-compatible) → /recherche (récap, public)
```

Les deux chemins (capture, saisie manuelle) convergent sur le même parcours ; le parcours ne pose que les questions manquantes, les compteurs « N sur X » sont inchangés.

### Le parseur (`lib/capture/parser.ts`)

- S'ancre sur les **unités** : `kWh/m²/an` (et variantes bruitées) → consommation, `kg CO₂/m²/an` → GES. Le chiffre peut être **à gauche** de l'unité sur la même ligne (« 172 kWh/m².an ») ou **juste au-dessus** (« 148 | 32* » avec l'unité en petit dessous) ; on prend le plus proche/aligné, attribution gloutonne unique.
- Ignore les astérisques, les totaux annuels (« 7 415 kWh/an »), « énergie finale », les coûts.
- **Nettoyage des jetons** : les caractères parasites collés au chiffre (`|`, `]`, `)`, `*`, `°`…) sont retirés avant de décider si c'est un nombre (« 148| », « 177] », « 32* »). Les milliers (« 7 415 ») et les montants (« 154 € ») ne sont jamais lus comme conso/GES ; une unité « énergie finale » sur la même ligne est ignorée.
- **Unités tolérantes ET strictes** : « kwhymŸan », « Kwh/m'.an », « kgCO2/m*an », « ke CO,/m'an », « kaCOy/mŸ » sont reconnues, mais un chiffre rattaché à une unité kg/CO₂ ne devient jamais la conso (et inversement).
- **Deux gros nombres côte à côte** (même encadré, barre facultative, astérisque ignoré) : le premier est la conso, le second le GES ; ils corrigent une lecture par unité qui les contredit.
- **Cohérence** : conso > GES, sinon « à vérifier ». GES lu à deux endroits avec deux valeurs → « à vérifier ».
- **Fiabilité honnête** : `ancre` seulement si le chiffre ET son unité sont fiables (unité canonique à un caractère près pour « ² », confiance unité ≥ 50, chiffre ≥ 60, pas de lecture discordante, cohérence OK) ; sinon `repli` (valeur préremplie, « à vérifier »).
- Champs texte : surface (« NN m² », virgule → point), étage (« Étage 5/6 » → 5, « Rez-de-chaussée » → 0), année (« Construit en 1950 »), date du DPE (« Date de réalisation du DPE : 19 mai 2026 » → 2026-05-19), lieu (voir « France entière » plus bas), type de bien.
- **Plausibilité** (hors plage → `null`, sans erreur) : conso 1–1000, GES 0–300, surface 5–500, étage −1..60, année 1500..année courante, date 2006..aujourd'hui.

### Relecture numérique ciblée et deuxième passe (`lib/capture/ocr-reader.ts`)

- Pour chaque boîte numérique rattachable à une unité (plausible ou non) et chaque gros nombre (8 au plus) : recadrage (marges réduites, caractères parasites exclus), agrandissement ×3/×4 sur fond blanc, relecture sur une ligne avec la liste blanche `0123456789`.
- La relecture **remplace** le chiffre seulement s'il est douteux (confiance < 80 ou un seul chiffre, ex. case coupée « 2 » au lieu de « 29 ») ; si elle contredit une lecture confiante au moins aussi sûre, on garde l'OCR mais la valeur passe « à vérifier ».
- **Deuxième passe** (binarisée/inversée) dès que conso/GES ne sont pas tous deux complets, `ancre` et cohérents ; on garde le meilleur des deux, champ par champ. Le mode diagnostic affiche la passe utilisée (`1`, `2` ou `1+2`), les durées et les relectures.

## Auto-hébergement du moteur (`public/ocr/v1/`)

| Fichier | Taille | Chargé quand |
| --- | --- | --- |
| `worker.min.js` (Tesseract.js 7.0.0, Apache-2.0) | 111 Ko | image choisie |
| `tesseract-core-{relaxedsimd-,simd-,}lstm.wasm.js` | ≈ 3,9 Mo chacun | **un seul** des trois, selon le navigateur |
| `fra.traineddata.gz` (`@tesseract.js-data/fra` 4.0.0 `best_int`) | 707 Ko | image choisie |

Aucun CDN tiers. Le dossier est versionné (`v1`) : pour changer de moteur ou de langue, créer `v2` et changer `OCR_BASE` dans `lib/capture/ocr-reader.ts`. En-têtes (`next.config.mjs`) : `Cache-Control: public, max-age=31536000, immutable`.

Poids au chargement de la page d'accueil : le code de dépôt/lecture (hors OCR) ; **Tesseract.js, le WASM et les données de langue sont chargés à la demande** (import dynamique) uniquement quand une image est choisie.

## CSP — ce qui a été ajouté (et pourquoi)

Toutes les directives existantes sont conservées. Ajouts, vérifiés sur un build de production (`next build && next start`) avec un vrai OCR :

1. `worker-src 'self'` : sous `strict-dynamic`, `'self'` est ignoré dans `script-src` ; sans cette directive le worker (même origine) est bloqué. Pas de `blob:` : le worker est chargé par URL (`workerBlobURL: false`).
2. `img-src … blob:` : uniquement pour l'**aperçu local** de la capture dans le récap (URL d'objet).
3. Sur `/ocr/*` (worker et WASM, hors middleware) : CSP propre `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'`. `'wasm-unsafe-eval'` n'est donc autorisé **que dans le worker**, pas sur les pages de l'application.

Aucune origine externe ajoutée. Le middleware exclut `/ocr/` (fichiers publics, sans session).

## Limites

- Délai maximal de lecture : 25 s (cible : < 10 s) ; au-delà, message + saisie à la main.
- Fichiers : JPEG/PNG/WebP, 15 Mo ; > 6000 px réduit automatiquement.
- Accès public : accueil, lecture, récap et questions se font **sans compte** (`/recherche` est public ; `?queryId=` reste protégé). La connexion n'est demandée qu'à « Voir les résultats » : toutes les réponses sont alors gardées dans le brouillon (`resume`) et on reprend à l'écran de lancement après connexion. L'aperçu de la capture, lui, n'est jamais stocké : il disparaît après la redirection de connexion (les valeurs sont conservées).
- La qualité dépend de la capture : texte trop petit/flou → champs « non lus » plutôt qu'inventés.

## Mode diagnostic (`?ocr-debug=1`)

Ajouter `?ocr-debug=1` à l'URL de l'accueil (aucun lien visible, utilisable en production), puis déposer une capture : l'accueil affiche l'image, les mots reconnus avec leurs boîtes, la décision du parseur pour chaque champ, et un bouton **« Copier le résultat brut (JSON) »** (mots + coordonnées, **sans l'image**). Ce JSON s'enregistre tel quel dans `tests/fixtures/ocr/real-<nom>.json` (+ `real-<nom>.expected.json`, ex. `{ "consoKwh": 148, "gesKg": 32 }`, rejoués automatiquement par `tests/capture-parser.spec.ts`) pour devenir une fixture de test texte (pas d'image tierce dans le dépôt). En mode diagnostic rien n'est enregistré ni navigué.

## Ajouter un second lecteur

L'interface est `CaptureReader { read(image: Blob): Promise<ExtractedDpe> }` (`lib/capture/types.ts`). Écrire un nouveau fichier `lib/capture/xxx-reader.ts` qui l'implémente (en respectant le schéma strict et les plages de plausibilité), puis le choisir dans `readCapture()` (`lib/capture/index.ts`). Le reste (récap, brouillon, parcours) ne change pas.

## Tests

- `tests/capture-parser.spec.ts` : parseur sur fixtures JSON (mots + boîtes), dans `tests/fixtures/ocr/`.
- `tests/import-capture.spec.ts` (desktop + mobile) : dépôt, collage, fichier, message « aucun chiffre », récap « à vérifier », aucune requête sortante portant l'image, et un **vrai OCR** sur une image synthétique dessinée dans le test. Lecteur factice injectable via `globalThis.__CAPTURE_READER__` (hors production seulement, branche éliminée du build).

## Recoupement des occurrences (conso / GES)

Une même grandeur apparaît souvent deux fois : la petite case récapitulative (« 177 | 29 », avec unités) et la flèche de l'échelle (grands caractères, unité parfois illisible). `crossCheckPanels` (`lib/capture/parser.ts`) les compare :

1. **Deux panneaux** : le x0 du titre « Emission de Gaz à Effet de Serre » sépare la consommation (gauche) du GES (droite). Sans les deux titres reconnus, rien n'est modifié.
2. **Candidats** : les lectures rattachées à une unité, plus le nombre aux plus grands caractères du panneau (≥ 1,25 × la hauteur médiane des mots, 1 à 3 chiffres plausibles) même sans ancre d'unité. Les petits chiffres de l'échelle (seuils) ne concourent pas.
3. **Décision** : concordantes → fiabilité inchangée (« lu » seulement si elle l'était) ; discordantes → candidat aux caractères les plus hauts (écart ≥ 15 %), sinon le plus confiant, **toujours « à vérifier »** ; les autres lectures restent dans le diagnostic. Aucune lecture ancrée mais un nombre dans le panneau → proposé, « à vérifier ».
4. **Classe** : la lettre A–G voisine de la flèche doit contenir la valeur (bornes conso 70/110/180/250/330/420, GES 6/11/30/50/70/100) ; sinon « à vérifier » (non bloquant). Le contrôle par la position de la flèche sur l'échelle n'est pas implémenté.
5. **Relecture des chiffres ambigus** (`lib/capture/ocr-reader.ts`) : pour les petites cases (caractères < 28 px), quatre lectures en liste blanche de chiffres — agrandi ×3/×4, ×6, binarisé aux seuils 110 et 160 — puis vote. Désaccord entre prétraitements = « à vérifier ».
6. **Diagnostic** (`?ocr-debug=1`) : pour chaque grandeur, tableau de toutes les lectures candidates (valeur, source, panneau, hauteur, confiance, ancre, retenue/écartée) et règle appliquée ; pour chaque relecture, le détail par prétraitement.

Fixtures : `real-figaro-ges25` (cas GES 25 → 29, **reconstruite** à partir des coordonnées du JSON de debug communiquées, pas le JSON brut : à remplacer par le JSON réel dès qu'il est copié depuis `?ocr-debug=1`) et `_reference-fiabilites.json` (sortie du parseur avant ce changement, pour la non-régression SeLoger / Bien'ici / Figaro).

**Prix retiré** : le prix de l'annonce n'est plus lu (aucun critère ne l'utilise) ; les montants en « € » sont ignorés, ils n'alimentent rien. La colonne `dpe_search_query.listing_prix` reste en base, nullable, **sans migration** : elle n'est plus remplie (les anciennes recherches qui contiennent un prix s'affichent normalement, la valeur n'est simplement plus lue). `POST /api/queries` accepte encore `listingPrix` d'un onglet ouvert avant la mise à jour, puis l'ignore.

## Énergie finale annuelle (kWh/an)

Lue à gauche d'une unité « kWh/an » (sans « m² »), en groupes de milliers (« 7 » « 415 ») ; plausible 200–100 000. Fiabilité « ancre » si « finale » est sur la ligne ou la ligne au-dessus, « repli » (à vérifier) pour un total isolé, absente si plusieurs totaux sans « finale ». Jamais confondue avec la consommation par m².

**Énergie finale : l'unité ne distingue pas un total d'une conso par m².** Sur une vraie capture (recadrage serré de l'étiquette Bien'ici), le DPE imprime « 7415 kWh/m².an (énergie finale) » sous le badge : même forme d'unité que la conso. Le parseur accepte donc un nombre de 4 à 5 chiffres (≥ 1000, une conso par m² n'y arrive jamais) suivi d'un mot qui COMMENCE par « kWh », quelle que soit la forme de l'unité (« kWh/an », « kWh/m².an », « kWh/m²/an », abîmée : « kWh/mŸan »), sur la même ligne, éventuellement en groupes de milliers. « ancre » si « finale » (flou : « frnale ») est sur la ligne ou la ligne juste au-dessus, « repli » (à vérifier) sinon, rien s'il y a plusieurs totaux sans « finale ». Garde-fous : jamais un montant (« 802 € » : pas de « kWh » collé) ; jamais un nombre de la ligne des badges (même ligne qu'une unité « kg » : candidat conso/GES, ex. « 5000 kWh/m²/an 999 kg CO₂/m²/an »). Captures réelles : Bien'ici recadrée → 7415 « ancre » ; Bien'ici complète → 7415 « repli » ; SeLoger et Figaro réels (aucun total annuel) → rien. Conso, GES et leurs fiabilités sont strictement inchangés sur les 16 fixtures (comparaison avant/après).

## Petites captures : agrandissement adaptatif et « non lu » plutôt qu'une fausse valeur

- **Agrandissement** (`workScale` dans `lib/capture/preprocess.ts`) : Tesseract lit mal des chiffres de moins de ~40 px. Les
  chiffres des badges mesurent ~3,2 % de la largeur de l'image (cas le plus petit observé) ; le facteur est donc
  `40 / (0,032 × largeur)`, borné à **×2 minimum** (comportement historique : une image de 626 px et plus reste à ×2),
  **×4 maximum**, et toujours dans le plafond (côté ≤ 4000 px, ≤ 14 Mpx). 440 px de large → ×2,84 ; 300 px → ×4.
  C'est une estimation par la largeur, pas une mesure de la hauteur des chiffres.
- **Deux gros nombres côte à côte** : « gros » = au moins 1,25 × la médiane des hauteurs de mots (1,4 avant : sur une petite
  capture agrandie, le texte courant est lui-même grand et les badges ne le dépassent que de ~1,3).
- **Refus plutôt que fausse valeur** — un nombre retenu *sans aucune unité lue* est refusé (« non lu », fiabilité « absent »,
  raison affichée dans le diagnostic) quand :
  1. la lettre de classe lue près de la flèche contredit sa classe (grille actuelle, `classOf`, mêmes seuils que
     `lib/dpe-labels.ts` : conso A ≤ 70, B ≤ 110, C ≤ 180, D ≤ 250, E ≤ 330, F ≤ 420 ; GES A ≤ 6, B ≤ 11, C ≤ 30, D ≤ 50,
     E ≤ 70, F ≤ 100) ;
  2. il est incohérent avec l'autre grandeur (consommation ≤ GES) ;
  3. un nombre plus grand, de même taille, le précède sur la rangée (« 161 | 24* » : 24 est le GES) ;
  4. la relecture ciblée n'a rien pu lire dans sa boîte (`unread`) : un chiffre a pu être avalé par un trait collé
     (« 61| » pour « 161 »).
- La ligne « (énergie finale) » (énergie finale **par m²**, ex. « 131 kWh/m².an ») n'est jamais candidate conso/GES ;
  « (énergie primaire) » n'est pas concernée.
- Non traité (chiffré dans la PR) : découpe de l'encadré des badges puis relecture de chaque cellule.

## Page d'annonce entière : zone du diagnostic

- **Zone** (`findDiagnosticZone`) : le titre en capitales « DIAGNOSTIC DE PERFORMANCE ÉNERGÉTIQUE » (flou : « ENERGETIQUE »)
  délimite la zone, jusqu'à « Montant estimé… » / « Services partenaires » / « À propos » (sinon 16 hauteurs de titre).
  La consommation et le GES ne sont cherchés **que dans cette zone** (ancres d'unité, nombres, deux gros nombres côte à côte,
  recoupement des panneaux) ; les autres champs (surface, étage, année, date, arrondissement, énergie finale) restent lus sur
  toute la page. Sans titre repéré : comportement inchangé pour les recadrages, mais une page entière (> 250 mots) ne propose
  jamais « le plus grand nombre » ni de couple de gros nombres.
- **Échelle mesurée** : les chiffres du badge mesurent ~2,85 × la hauteur des mots du titre (77 px pour 27 px sur le fichier
  d'origine, 76 px pour 26 px sur la page). Tant que conso/GES ne sont pas lus « avec ancre », le lecteur relit la seule zone
  (recadrage agrandi jusqu'à ~56 px de chiffres, ×4 maximum, 4200 px maximum) et fusionne champ par champ.
  Limite constatée : sur une page réduite à 1280 px, même la zone recadrée donne des chiffres fondus (« 167124" ») ; le résultat
  est alors « non lu », jamais une fausse valeur.
- **Plausibilité ADEME** (base dpe03existant, 10,9 M d'appartements) : conso 10–800 kWh/m²/an (p0,01 = 19 ; p99,9 = 796),
  GES 0–200 kg/m²/an (p99,9 = 159 ; p99,99 = 276). Avant : 1–1000 et 0–300.
- **Arrondissements** : toutes les mentions (« Marseille 4e », « MARSEILLE 5E », code 13004) sont relevées, hors lignes
  d'adresse postale (agence). Une seule valeur → « lu » ; plusieurs → valeur du code postal (sinon la plus citée), « à vérifier »,
  et l'ambiguïté vue par une seule des deux passes l'emporte à la fusion.
- **Date de réalisation du DPE** sur deux lignes (« … : 24 septembre » / « 2026 ») : l'année est cherchée sous le mois ; si elle
  n'a pas été lue, la cellule est relue (×3). « Diagnostic réalisé après le 1er juillet 2021 » n'est jamais la date du DPE.

## DPE après juillet 2021 : gros chiffres coupés, indices, astérisque

Symptôme (capture à deux jauges côte à côte, « 212 kWh/m²/an » et « 46* kg CO₂/m²/an ») : le récap lisait 21 et 2, tous deux « à vérifier ».

**Cause.** Tesseract coupe parfois un gros nombre en deux mots de même hauteur, séparés d'un souffle (« 212 » → `2` + `12`, ou `21` + `2`). Le parseur ne gardait qu'un morceau : la valeur perdait un chiffre, et l'autre morceau pouvait être pris pour une valeur (ou pour le GES). L'indice de « CO₂ » / « m² », lu à part comme un « 2 », était un autre candidat parasite.

**Correctifs (`lib/capture/parser.ts`).**
- `mergeDigitFragments` (appelée par `splitBars`, donc partout : parseur, relectures, diagnostic) recolle deux mots numériques de même rangée (écart vertical < 0,3 h), de même hauteur (≥ 80 %), quasi contigus (écart < 0,35 h), **seulement quand ils sont nettement plus hauts que le texte courant** (≥ 1,4 × la hauteur médiane : badge, flèche de l'échelle), jamais au-delà de 4 chiffres. « 1 180 € », « 12 30 » (petits caractères) ne sont pas touchés. L'astérisque reste ignoré (il s'efface comme avant).
- `numberTokens` écarte un chiffre isolé collé à un mot « CO », « m », « kg », « kWh » (ou suivi de « /m… »), plus petit : c'est un indice d'unité, jamais une valeur.
- Cohérence avec la lettre de classe (déjà présente dans `crossCheckPanels`, bandes `classOf` : conso D 181–250, GES D 31–50) : une valeur contraire à la lettre lue près de la flèche est « à vérifier » avec le message « classe D lue près de la flèche mais 21 relève de la classe A » ; sans unité lue, elle est refusée (« non lu »).

**Petite fenêtre recadrée (627 × 238, chiffres de 12 à 14 px dans un cadre « 212 | 46* »).** Sur une vraie capture, l'OCR sortait « 21 » + « 2] » : le trait vertical du cadre collé au dernier chiffre, boîte deux fois trop haute ; le « 2] » devenait le GES.
- `splitBars` sépare « 2] » en chiffre + trait (`barGlued`) ; `mergeDigitFragments` recolle alors « 21 » + « 2 » en 212, ne recolle jamais deux nombres séparés par un trait (« 95 | 8* » ≠ 958).
- Si la lecture de la page ne donne pas deux valeurs ancrées, `rereadFrame` (`ocr-reader.ts`) relit le cadre seul : repéré sous « Performance énergétique » (`findNumberFrameBox`), agrandi ×3 puis ×4 puis ×5, découpé case par case selon les traits verticaux, une ligne (PSM 7), chiffres et astérisque seulement, vote entre l'image et deux binarisations. La lettre de classe de la flèche est lue à part (A–G, blanche sur fond coloré). Si la consommation contredit la lettre, l'échelle suivante est essayée. `withFrameWords` remplace le bruit de la page par ces nombres ; à fiabilité égale, cette lecture l'emporte, sauf si elle contredit la lettre.
- Cohérence : une valeur contraire à la lettre voisine de la flèche est « à vérifier » : « classe E lue près de la flèche mais 405 relève de la classe F ».
- Le « 46 » de la jauge de droite recoupe déjà le GES (lectures concordantes) ; la fiabilité n'est pas relevée pour autant (le contrat de `_reference-fiabilites.json` est inchangé).
- **Non résolu** : à 330 px de large, « 305 » peut être lu « 405 » (signalé « à vérifier » si la lettre est lue) ou rien du tout ; ces cas ne sont pas dans les tests.

**Tests.** `tests/fixtures/ocr/dpe2021-*.json` : quatre images synthétiques (valeurs inventées : 212/46 D, 95/8 B, 305/62 E, 146/24 C) passées dans le vrai OCR, seuls les mots et boîtes sont gardés ; un test OCR réel (`import-capture.spec.ts`, canvas) ; tests de recollage, de non-recollage des petits nombres, d'indice et de lettre contraire (`capture-parser.spec.ts`).
**Non vérifié** : la capture réelle de l'utilisateur n'est pas dans le dépôt ; la segmentation de son OCR peut différer de celle des images synthétiques.

## Rééchantillonnage déterministe (`lib/capture/resample.ts`)

`drawImage` + `imageSmoothingQuality` n'est pas identique d'un navigateur à l'autre (« high » ignoré ou dégradé en « low » sur certains) : le même fichier donnait `161|24*` chez l'un et `161j24` chez l'autre, et la capture était refusée. Tous les agrandissements (page, zone du diagnostic, chiffres seuls ×3/×4, année de la date) passent donc par un **Lanczos 3 séparable en JavaScript** sur des niveaux de gris (transparence composée sur blanc).

- Plafonds : 16 Mpx en sortie et budget de 3 s ; image de travail 14 Mpx (7 Mpx sur téléphone / `deviceMemory ≤ 4`). Au-delà, ou en cas d'exception : repli sur `drawImage` (non déterministe mais jamais bloquant). `resampleLog` garde les 50 dernières mesures (méthode, durée).
- Test : lecture réelle du recadrage 630×267 avec `imageSmoothingQuality` forcé à low / medium / high → toujours 161 / 24.

## Garde-fous ajoutés (valeurs sans ancre d'unité seulement)

- **Rapport GES/consommation** : plage [0,009 ; 0,33] (plus petit centile 1 / plus grand centile 99 par énergie de chauffage, base ADEME, 40 000 appartements ; ~0,19 % des logements de chaque côté). Hors plage et sans unité lue : refusé. Une valeur ancrée sur son unité n'est jamais refusée (bois, réseau de chaleur).
- Un nombre pris dans une ligne de texte (≥ 2 mots) n'est jamais candidat sans ancre (« Diagnostic réalisé après le 1er juillet 2021 »). À hauteurs voisines (< 15 %), l'unité lue l'emporte sur un nombre sans ancre.
- `j`, `I`, `l`, `!` entre deux nombres = barre (`161j24*`).
- `unread` : une valeur dont la relecture n'a rien lu n'est refusée que si aucune lecture ancrée ne donne déjà la même valeur.

## Récap partiel (conso/GES non lus)

Avant : la capture n'ouvrait le récap que si la consommation ou le GES était lu (`hasDiagnosticFigures`). Maintenant : dès qu'**au moins un champ** est lu (`hasAnyField` : conso, GES, surface, étage, année, date, arrondissement, code postal, type de bien, énergie finale), le récap s'ouvre. Si la consommation et/ou le GES manquent, un bandeau (`recap-missing-figures`) l'annonce — message pour les deux, pour la conso seule ou pour le GES seul — et les champs restent vides, à saisir ; une fois renseignés, le bandeau disparaît. La consommation reste demandée avant le lancement de la recherche (étape `conso`). Rien de lu du tout : toujours « Je ne trouve pas de diagnostic énergétique ».


## Nombre de niveaux de l'immeuble

Champ facultatif `nbNiveaux` (« Nombre d'étages de l'immeuble », 1..60 ; un seul champ depuis la PR « niveaux-unique ») lu par `parseNiveaux` : « Étage 5/6 » → 6 et « 3e étage sur 4 » → 4 **ancre** ; « 4e étage (sur 10) » (parenthèses : ce que compte « sur N » n'est pas précisé) → 10 **repli** (à vérifier) ; incohérent (N < étage) ignoré. Captures réelles : SeLoger (étage 5, 6 niveaux, ancre), Bien'ici page (0/5, ancre), Bien'ici pages complètes (« 4e étage (sur 10) » → étage 4, 10 niveaux, repli). Détails côté critère : `docs/ui-notes.md`.

## Arrondissement ambigu : message dédié

Quand la page cite plusieurs arrondissements (fil d'Ariane « 4e (13004) » et titre « MARSEILLE 5E »), `parseArrondissement` renvoie aussi la liste (`arrondissementsCites`, ≥ 2, ordre croissant ; vide sinon ; conservée à la fusion des deux passes, l'ambiguïté vue par une seule passe l'emporte). Elle voyage dans le brouillon (`capture.arrondissementsCites`, assainie à la lecture) jusqu'au récap, qui affiche « La page cite deux arrondissements (4e et 5e) : vérifie lequel est le bon. » (« plusieurs » à partir de trois) au lieu de « valeur déduite de la position des chiffres… ». Le bandeau « à vérifier » ne cite plus l'arrondissement dans ce cas ; le message disparaît dès que l'arrondissement est modifié.

## France entière : lieu, type de bien, étages (PR C)

Le récap « On a lu ça sur ta capture, c'est bon ? » n'est plus limité à Marseille.

### Ce que le parseur lit (`lib/annonce-text.ts`, partagé avec `lib/parse-annonce.ts`)

Module de fonctions pures, **sans la table des communes** (`lib/communes.ts`, ~1,2 Mo, serveur seulement) : le parseur tourne dans le navigateur. Il reconnaît la *forme* d'un lieu ; la validité d'un code postal est vérifiée ensuite par la route publique `/api/communes?codes=` (`validateLieu`, `lib/capture/index.ts`).

- **Lieu** (`readLieu`) → champ `codePostal` (5 chiffres). Une capture de page entière est pleine de bruit (carte : prix en « 180k € », numéros de rues, « 18000 » ; fil d'Ariane « Marseille (13000) » ; pied de page de l'agence) : **un code à 5 chiffres n'est jamais un lieu à lui seul**.
  - **Lus d'emblée** : un arrondissement écrit (« Paris 20e » → 75020, « Paris 1er » → 75001, « Lyon 3e » → 69003, « Marseille 4e » → 13004 ; aussi « (4e) », « 4ème ») ou un code d'arrondissement accompagné du nom de SA ville (« 13004 Marseille », « Paris 75020 ») ; numéro hors de la ville (Paris 21e, Lyon 10e, Marseille 17e) : rien ; « Paris 3e étage » n'est pas un arrondissement. « 13004 » seul, « Code postal 13004 », « 13004 Paris » : rien.
  - **Priorité au titre** : « 13004 Marseille 4e (…) » (sous-titre) ou « Marseille 4e (13004) » (fil d'Ariane), ville + arrondissement + code ensemble, l'emporte sur les simples mentions du texte (« proche de Paris 5e », « Marseille 5e » dans un titre).
  - **Incohérent → rien** : plusieurs lieux lus qui se contredisent (sans « titre » qui tranche) : `codePostal` vide, « non lu » ; pour Marseille, la liste `arrondissementsCites` reste connue et le récap dit « La page cite deux arrondissements (4e et 5e) : choisis le bon. » tant qu'aucun lieu n'est choisi.
  - **Autre code postal** (01 à 95, 97, 98) : il n'est lu que collé au nom de SA commune. Le parseur ne connaît pas la table : il sort des *candidats* (`lieuCandidats` : code + mots voisins, au plus 6 codes × 8 groupes de mots, transitoire) et `readCapture` les vérifie auprès de `GET /api/communes?verify=` (la commune du code doit porter l'un des noms lus). Exactement un code vérifié → lu ; aucun (bruit : « Ter F 18000 Rte ») ou plusieurs → « non lu » ; route injoignable → « non lu ». Le nom de la commune affiché vient de la table, jamais de la capture ; la liste transitoire est vidée avant le récap et le brouillon. Ces mots voisins (lettres seulement) partent vers notre propre route `/api/communes` (GET, même origine), sans l'image ; ils ne sont envoyés que si aucun arrondissement n'est lu.
  - **Jamais lu** : référence (« Réf. 18342 », « N° », « Mandat »…), montant (« 12345 € », « 180k »), surface, forme impossible (00123, 99999) ; **adresse postale de l'agence** : tout mot situé sur la même rangée qu'un mot de voie (rue, avenue, boulevard…) et jusqu'à ~45 hauteurs de caractère à sa droite est écarté AVANT de relire les lignes (l'OCR coupe souvent « boulevard Exemple - 75012 PARIS » en morceaux : le mot de voie n'est alors plus sur la même ligne que le code).
  - **Un nom de quartier n'est pas une commune** (« Père Lachaise - Réunion », « Part-Dieu », « Vieux-Port ») : seuls un nombre d'arrondissement ou un code postal accompagné de sa commune sont reconnus.
  - Le champ historique `arrondissement` (1..16, Marseille) reste rempli quand le code retenu est 13001–13016 ; un lecteur plus ancien qui ne donne que lui est converti en `130NN` par `extractedToDraft`.
- **Type de bien** (`readTypeBien`) → `typeBien` : « maison », « villa » → maison ; « appartement », « studio » → appartement (lus) ; « 2 pièces » à « 5 pièces », « T2 » à « T5 » → appartement **à vérifier** (une maison compte aussi ses pièces), sauf si « maison » ou « villa » est écrit (« Maison 5 pièces » → maison lue). « maison de retraite », « maison de quartier », « maison médicale »… ne comptent pas. Les deux types cités : le premier (le titre) l'emporte, à vérifier. 1 pièce, T1, T6 : rien.
- **Étage et étages de l'immeuble** : « 3e étage sur 4 » → étage 3 et 4 étages (lu) ; « Étage 5/6 » → 5 et 6 ; « 4e étage (sur 10) » → 4 et 10, à vérifier ; jamais un nombre d'étages inférieur à l'étage.
- **Surface** : la valeur décimale quand elle est présente (« Surface habitable : 26,83 m² »), le titre pouvant l'arrondir (« 27 m² ») ; le terrain, le jardin, la cave… ne sont jamais la surface.

### Le récap

- La ligne « Arrondissement » (1 à 16) est remplacée par **« Lieu »** : la même saisie assistée que le parcours (`LieuPicker` : chips de codes postaux, cinq au plus, « Toute la ville » pour Paris, Lyon et Marseille), lue / à vérifier / non lu. Lieu non lu : « non lu — on te le demandera ensuite », puis l'étape « Où est le bien ? ». Le récap ne propose jamais « à vérifier » pour un lieu : il est lu ou non lu.
- Nouvelle ligne **« Type de bien »** (—, Maison, Appartement), lu / à vérifier / non lu. **Type lu** (même « à vérifier », confirmé au récap) : il préremplit la réponse, donc la question « Maison ou appartement ? » est **sautée** ; non lu : la question est posée ensuite. Corriger le type au récap met à jour étage et niveaux.
- **Maison** : l'étage et le « Nombre d'étages de l'immeuble » sont masqués (même lus) et ne sont jamais envoyés ; repasser sur « Appartement » les réaffiche avec les valeurs lues. Le champ « Nombre d'étages de l'immeuble » est celui de la PR « niveaux-unique » (aucun doublon recréé).
- Brouillon : `parsed.codePostal` (5 chiffres) et `parsed.typeBien` sont revalidés à la lecture (valeur invalide : écartée, donc redemandée) ; la fiabilité `codePostal` / `typeBien` manquante vaut « non lu ».

### Tests et données

Textes synthétiques (aucune annonce réelle, ni adresse, ni téléphone, ni nom) : `tests/fixtures/annonces/{paris,lyon,rural,maison}.txt`, convertis en mots OCR par `tests/capture-parser.spec.ts` ; scénarios du récap dans `tests/import-capture.spec.ts` ; préremplissage du parcours dans `tests/recherche-wizard.spec.ts`. Le scoring et la règle d'unicité ne sont pas touchés.

## Lecture de secours (petites captures à cadres)

L'analyse de mise en page de Tesseract peut écarter tout le contenu d'un diagnostic à cadres et barres colorées : ni nombres ni unités. Si la consommation ou le GES manque encore après les deux passes, une lecture de secours blanchit les aplats de couleur et les longs traits (`cleanForRescue`, `lib/capture/preprocess.ts`), lit en « texte épars » à deux largeurs (`RESCUE_WIDTHS`) et ne comble que les champs vides, toujours « à vérifier » (`fillFromRescue`). Refusés : valeur sans unité, contraire à la lettre de classe, ou couple consommation ≤ GES.

## Format compact (deux cases et flèche de classe, sans échelle A–G)

Affiché par certaines annonces au clic sur le diagnostic. Il passe par la lecture ordinaire. Trois points protègent les grandes captures (double densité) :
si la relecture ×3 d'un grand nombre ne lit rien, un essai réduit (`rereadScale`) peut confirmer les chiffres déjà lus, jamais en proposer d'autres ; un dernier chiffre collé au trait du cadre (« 27 » + « 0| ») est recollé ;
à la fusion des deux passes, une valeur sans unité lue et incohérente (consommation ≤ GES) est laissée vide. La ligne « énergie finale » n'est jamais la consommation.
Limite connue : à partir d'environ 1 800 px de large, la lecture peut dépasser le délai de 25 s. Tests : `tests/capture-compact.spec.ts` (images synthétiques).
