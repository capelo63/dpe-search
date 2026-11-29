# Notes UI

## Refonte Ouestcebien (checkpoint UI, cf. PR "refonte de l'interface")

Passage d'un formulaire d'outil perso à un parcours grand public, guidé,
mobile d'abord. Le fonctionnement métier (recherche, scoring, auth,
migration douce) reste identique — seule l'interface change.

### Design tokens

- Police : Plus Jakarta Sans (`next/font/google`, poids 400-800), variable
  CSS `--font-plus-jakarta-sans`, appliquée via `font-sans` sur `<body>`.
- Palette (`app/globals.css`, variables HSL dérivées des hex validés) :
  encre `#14213D` (texte principal, token Tailwind `ink`), texte secondaire
  `#3F4A63` (`ink-secondary`/`muted-foreground`), fond de page `#F6F7FB`
  (`background`/`muted`), cartes `#FFFFFF` (`card`), bordure douce `#DCE0EC`
  (`border`/`input`), accent `#2B44FF` (`primary`), fond de sélection
  `#EEF1FF` (`secondary`/`accent`), surlignage `#FFE066` (`highlight`).
- Rayons : `rounded-card` (22px, cartes), `rounded-field` (16px, champs),
  `rounded-full` (boutons/pastilles). Une seule ombre autorisée :
  `shadow-hero` (carte de saisie de l'accueil uniquement).
- Composants réutilisables dans `components/ui/` : `Button` (variants
  primary/secondary/highlight), `ChoiceCard` (grande carte-radio/checkbox,
  vrai `<input>` dans un vrai `<label>`), `Chip`, `ProgressBar`, `Highlight`
  (mot surligné dans un titre — `box-decoration-break: clone` pour éviter
  tout chevauchement visuel si le span wrappe sur deux lignes), `ResultCard`,
  `EmptyState`.

### Écrans

- **`/` (accueil)** — hero deux colonnes (texte + carte de saisie "colle
  l'annonce"), section "Comment ça marche" (3 étapes numérotées), bandeau
  tarif (fond encre, CTA jaune), footer (liens placeholder). Toujours
  protégé par l'auth à ce stade (pas de landing publique, prévue au
  checkpoint 3).
- **`/recherche`** (nouvelle route, remplace l'ancien formulaire une-page
  sur `/`) — parcours une question par écran : conso EP (obligatoire) →
  émission GES (facultatif) → étage (obligatoire seulement si GES absent,
  règle métier existante inchangée) → quartier (arrondissement(s) +
  "tout Marseille") → détails annonce (repliés, écran de lancement final).
  Écran "On a compris ça, c'est bon ?" (récap en pastilles) inséré en tête
  de parcours si l'utilisateur est arrivé via le collage d'une annonce
  (`lib/parse-annonce.ts` + `lib/recherche-draft.ts`, sessionStorage —
  jamais d'IA, juste des heuristiques regex prudentes qui ne devinent
  jamais une valeur ambiguë). État du parcours piloté par `?step=` dans
  l'URL (le bouton retour du navigateur fonctionne nativement) ; les
  réponses elles-mêmes vivent en state React du seul composant monté — pas
  de remount entre étapes. `?queryId=xxx` pré-remplit toutes les réponses
  (fonction "Modifier la recherche") sans sauter les écrans : contrairement
  au flux "collage d'annonce", on reparcourt chaque question pour pouvoir
  la corriger, cohérent avec l'ancien comportement "tout est déjà rempli,
  modifiable sur une page".
  N'a **pas** le header global (`app/(app)/layout.tsx`) : en-tête dédié
  (retour rond 44px, logo centré, barre de progression), d'où la route
  placée hors du groupe `(app)`.
- **`/shortlist/[queryId]` (résultats)** — header avec décompte + pastilles
  récap (conso/GES/étage/quartier) + lien "Modifier la recherche". Liste de
  `ResultCard` (remplace l'ancien tableau `TableCandidats`, supprimé) +
  carte MapLibre à pins numérotés (ordre de la liste, pin n°1 en accent et
  plus gros — élément custom, cf. piège ci-dessous). Desktop : deux
  colonnes (liste / carte sticky). Mobile : liste d'abord, bascule "Voir la
  carte"/"Voir la liste". Panneau de filtres existant conservé
  (`FiltresDynamiques`, juste restylé) derrière un disclosure "Affiner les
  filtres" — fonctionnalité inchangée, pas mentionnée explicitement par le
  brief mais retirée aurait réduit le produit.
- **Aucun résultat** (même route, 0 candidat) — `EmptyState` avec
  illustration SVG inline (loupe + point d'interrogation), 3 pistes
  ("Essaie plutôt"), boutons "Modifier la recherche"/"Nouvelle annonce".
- **`/historique` → "Mes recherches"`** et **`/login`** — alignés au design
  system (cartes, `Button`, `Chip`, `EmptyState`) sans refonte en
  profondeur, comme demandé.

### Pins numérotés MapLibre — piège position

`new maplibregl.Marker({ element })` ne crée PAS de wrapper séparé comme le
marker SVG par défaut : l'élément fourni devient directement celui que
MapLibre positionne (translate() inline). Un transform CSS de survol
appliqué sur ce même élément écraserait son positionnement. Solution :
`createMarkerElement()` (`components/CarteCandidats.tsx`) crée un conteneur
extérieur (positionné par MapLibre) contenant un `.dpe-pin` intérieur (seul
élément stylé/animé par `.dpe-marker-highlighted`, cf. `app/globals.css`) —
même pattern que l'ancien marker SVG-dans-wrapper, appliqué à un élément
custom.

### Probabilité affichée (3 niveaux) — seuils proposés

`lib/probability.ts` (nouveau fichier, lit `lib/scoring.ts` sans le
modifier) traduit le score N/M dynamique existant en 3 niveaux grand
public, à partir des 3 paliers déjà distingués par `scoreTier()` :

| Score / total              | Tier (`scoreTier`) | Niveau affiché  | Style                      |
|-----------------------------|---------------------|-----------------|----------------------------|
| `score === total`            | `high`              | Très probable   | fond encre, texte blanc    |
| `score === total - 1`        | `medium`            | Probable        | fond jaune, texte encre    |
| le reste (2+ critères manqués)| `low`              | Possible        | fond gris clair, texte encre |

À valider : ces seuils reprennent tels quels ceux déjà en place (aucun
changement de `lib/scoring.ts`), simplement renommés/recolorés pour un
public non technique.

### Écarts/simplifications assumés par rapport au brief (à valider)

- **Quartier "cases à cocher multiples"** : le brief décrit des checkboxes
  (plusieurs arrondissements à la fois) mais le moteur de recherche
  (`lib/ademe.ts::searchDpe`) ne supporte qu'un code postal unique OU les 16
  arrondissements d'un coup — pas de sous-ensemble arbitraire. Implémenté
  en vrais `<input type="checkbox">` (accessibilité honnête) mais
  fonctionnellement contraint à une seule sélection individuelle à la fois
  (cocher en décoche une autre), "Tout Marseille" décochant le reste —
  reprend exactement la logique actuelle derrière une UI plus engageante.
  Un vrai multi-arrondissement nécessiterait une évolution du moteur de
  recherche, hors scope de ce checkpoint UI.
- **Surcharge manuelle étiquette DPE/GES** supprimée du parcours (~5% de cas
  bord, ancien régime DPE) : le calcul automatique (`lib/dpe-labels.ts`)
  reste appliqué silencieusement à la soumission, mais il n'y a plus
  d'entrée UI pour la corriger à la main dans `/recherche`. À réintroduire
  si besoin (ex. dans l'étape détails).
- **Statuts candidat** : `ResultCard` n'expose qu'un bouton binaire
  "Garder"/"Gardée" (`confirme` ⇄ `a_verifier`). Les statuts `ecarte` et
  `visite` restent supportés par l'API/le modèle de données mais ne sont
  plus accessibles depuis cette carte simplifiée.
- **Lien "← Nouvelle recherche"** de l'ancien header shortlist retiré (le
  logo du header global + "Mes recherches" couvrent déjà la navigation) ;
  seul "Modifier la recherche" reste dans la rangée de pastilles, comme
  décrit par le brief.
- **Quota "5 recherches gratuites par mois"** : affiché sur l'accueil mais
  pas appliqué (hors scope) — `TODO(quota)` commenté dans
  `app/api/queries/route.ts` rappelant qu'une recherche à 0 résultat ne
  devra pas être décomptée une fois le quota réellement implémenté.

## Historique (consignes antérieures, toujours valides)

- **Signature DPE** : matching exact sans tolérance par défaut (repli ±0.5
  seulement si l'exact ne renvoie rien, cf. `lib/ademe.ts`).
- `nb_log_rnc` (registre copropriétés) prime sur `nb_log` (estimation
  géométrique BDNB) pour tout ce qui touche au nombre de lots — encodé dans
  `lib/bdnb.ts::BdnbEnrichment.nbLots`.
