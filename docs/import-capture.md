# Import par capture d'écran (lecture OCR dans le navigateur)

Un visiteur dépose (ou colle) une capture d'écran d'annonce ; on en lit **uniquement des chiffres** (consommation, GES, surface, étage, année, date du DPE, prix, arrondissement) avec de l'OCR qui tourne **dans son navigateur**. Pas de clé d'API, pas de route serveur de lecture, pas de migration.

## Principes

- **L'image ne quitte jamais l'appareil** : aucun envoi réseau, aucun stockage (ni sessionStorage, ni localStorage, ni serveur), aucun log. Elle reste en mémoire ; l'URL d'objet de l'aperçu est révoquée à la sortie du récap et le worker est terminé après la lecture.
- **On ne copie rien de l'annonce** : le schéma de sortie (`ExtractedDpeSchema`, Zod `.strict()`) ne contient que des nombres, une date et un arrondissement. Aucun texte libre.
- **On ne devine jamais** : valeur illisible ou hors plage = `null`, signalée « non lu » sur le récap.
- **Chaque valeur porte une fiabilité** : `ancre` (rattachée à une unité/un libellé), `repli` (déduite par position → « à vérifier »), `absent`.
- **Rien ne part sans confirmation** : l'écran « On a lu ça sur ta capture, c'est bon ? » est obligatoire avant le parcours de questions.
- Les classes A–G ne sont pas extraites ; sans conso **ni** GES (kWh et kg CO₂), aucune recherche n'est lancée (message dédié → « Refaire une capture » / « Saisir à la main »).

## Fonctionnement

```
image (drop / Ctrl+V / fichier)
  └─ lib/capture/file-check.ts   octets magiques JPEG/PNG/WebP, 15 Mo max
  └─ lib/capture/index.ts        readCapture() — import dynamique d'OcrReader
       └─ lib/capture/preprocess.ts   réduction > 6000 px, agrandissement ×2 (plafonné), niveaux de gris + contraste
       └─ lib/capture/ocr-reader.ts   Tesseract.js (worker), mots + boîtes ; 2ᵉ passe binarisée/inversée si conso ou GES manque
       └─ lib/capture/parser.ts       fonction pure : mots + boîtes → ExtractedDpe + décisions
  └─ lib/capture/to-draft.ts     ExtractedDpe → même type que le collage de texte (`ParsedAnnonce`) + fiabilités
  └─ sessionStorage `ouestcebien:recherche-draft` (clé inchangée, rétro-compatible) → /login si besoin → /recherche (récap)
```

Les deux chemins (texte collé, capture) convergent sur le même récap puis le même parcours ; le parcours ne pose que les questions manquantes, les compteurs « N sur X » sont inchangés.

### Le parseur (`lib/capture/parser.ts`)

- S'ancre sur les **unités** : `kWh/m²/an` (et variantes bruitées) → consommation, `kg CO₂/m²/an` → GES. Le chiffre peut être **à gauche** de l'unité sur la même ligne (« 172 kWh/m².an ») ou **juste au-dessus** (« 148 | 32* » avec l'unité en petit dessous) ; on prend le plus proche/aligné, attribution gloutonne unique.
- Ignore les astérisques, les totaux annuels (« 7 415 kWh/an »), « énergie finale », les coûts.
- **Repli** : deux gros chiffres côte à côte séparés par une barre verticale = (conso, GES), marqués `repli` (« à vérifier »).
- Champs texte : surface (« NN m² », virgule → point), étage (« Étage 5/6 » → 5, « Rez-de-chaussée » → 0), année (« Construit en 1950 »), date du DPE (« Date de réalisation du DPE : 19 mai 2026 » → 2026-05-19), prix (nombre + « € »), arrondissement (« Marseille 4e » ou 130NN).
- **Plausibilité** (hors plage → `null`, sans erreur) : conso 1–1000, GES 0–300, surface 5–500, étage −1..60, année 1500..année courante, date 2006..aujourd'hui, prix 1 000–50 000 000.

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
- L'aperçu de la capture n'apparaît dans le récap que si l'on y arrive sans rechargement : après une redirection de connexion (lien magique), l'image n'existe plus (volontairement non stockée) ; les valeurs lues, elles, sont conservées.
- La qualité dépend de la capture : texte trop petit/flou → champs « non lus » plutôt qu'inventés.

## Mode diagnostic (`?ocr-debug=1`)

Ajouter `?ocr-debug=1` à l'URL de l'accueil (aucun lien visible, utilisable en production), puis déposer une capture : l'accueil affiche l'image, les mots reconnus avec leurs boîtes, la décision du parseur pour chaque champ, et un bouton **« Copier le résultat brut (JSON) »** (mots + coordonnées, **sans l'image**). Ce JSON s'enregistre tel quel dans `tests/fixtures/ocr/<nom>.json` pour devenir une fixture de test texte (pas d'image tierce dans le dépôt). En mode diagnostic rien n'est enregistré ni navigué.

## Ajouter un second lecteur

L'interface est `CaptureReader { read(image: Blob): Promise<ExtractedDpe> }` (`lib/capture/types.ts`). Écrire un nouveau fichier `lib/capture/xxx-reader.ts` qui l'implémente (en respectant le schéma strict et les plages de plausibilité), puis le choisir dans `readCapture()` (`lib/capture/index.ts`). Le reste (récap, brouillon, parcours) ne change pas.

## Tests

- `tests/capture-parser.spec.ts` : parseur sur fixtures JSON (mots + boîtes), dans `tests/fixtures/ocr/`.
- `tests/import-capture.spec.ts` (desktop + mobile) : dépôt, collage, fichier, message « aucun chiffre », récap « à vérifier », aucune requête sortante portant l'image, et un **vrai OCR** sur une image synthétique dessinée dans le test. Lecteur factice injectable via `globalThis.__CAPTURE_READER__` (hors production seulement, branche éliminée du build).
