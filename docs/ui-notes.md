# Notes UI

Nom : `lib/brand.ts` (nom, logo, domaine, URL publique) ; textes : `lib/copy.ts`.

## Refonte de l'interface (checkpoint UI, cf. PR "refonte de l'interface")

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

- **`/` (accueil)** — hero deux colonnes (texte + carte « Colle ou dépose
  la capture du diagnostic », cf. section Import par capture), section "Comment ça marche" (3 étapes numérotées), bandeau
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

- **Surcharge manuelle étiquette DPE/GES** supprimée du parcours (~5% de cas
  bord, ancien régime DPE) : le calcul automatique (`lib/dpe-labels.ts`)
  reste appliqué silencieusement à la soumission, mais il n'y a plus
  d'entrée UI pour la corriger à la main dans `/recherche`. À réintroduire
  si besoin (ex. dans l'étape détails).
- **Lien "← Nouvelle recherche"** de l'ancien header shortlist retiré (le
  logo du header global + "Mes recherches" couvrent déjà la navigation) ;
  seul "Modifier la recherche" reste dans la rangée de pastilles, comme
  décrit par le brief.
- **Quota "5 recherches gratuites par mois"** : affiché sur l'accueil mais
  pas appliqué (hors scope) — `TODO(quota)` commenté dans
  `app/api/queries/route.ts` rappelant qu'une recherche à 0 résultat ne
  devra pas être décomptée une fois le quota réellement implémenté.

### Ajustements post-revue (deuxième passe)

- **Quartier, vrai multi-select** : `lib/ademe.ts::searchDpeBySignature`
  acceptait déjà une liste arbitraire de codes INSEE (la restriction à un
  seul code postal était uniquement dans le wrapper `searchDpe` et le
  schéma de saisie). `SearchDpeParams.codePostal` -> `codesPostaux: string[]`,
  `newSearchQuerySchema.codePostal` -> `codesPostaux: z.array(...)`,
  nouvelle colonne `dpe_search_query.codes_postaux` (tableau Postgres,
  nullable — cf. `supabase/migrations/20261129_dpe_multi_arrondissements.sql`).
  Les cases à cocher de l'étape quartier sont désormais un vrai multi-select
  (coché A ET B simultanément, "Tout Marseille" décochant les deux).
- **Statuts candidat** : `ResultCard` expose maintenant "Garder" ET
  "Écarter" (en plus de "Voir sur la carte"). Les candidats `ecarte` sont
  masqués par défaut de la liste principale (pas un résultat à part
  entière) mais restent accessibles via un lien "Voir les candidats écartés
  (N)" au-dessus de la liste — jamais perdus, juste mis de côté. Le statut
  `visite` reste supporté par l'API/le modèle de données mais n'a pas de
  bouton dédié dans cette carte (seuls Garder/Écarter sont exposés).
- **Marque centralisée** (`lib/brand.ts` : `BRAND_NAME`, `BRAND_LOGO_PARTS`,
  `BRAND_DOMAIN`, `BRAND_URL`, `BRAND_SUBTITLE`) : un futur rebrand se résume à modifier ce fichier.
  `components/ui/Logo.tsx` (nouveau) rend le logo texte partagé par le
  header global et l'en-tête du parcours `/recherche`. `app/layout.tsx`
  (title/description), le pied de page de l'accueil (nouvelle ligne de
  marque + sous-titre) et le nom de fichier d'export de l'historique lisent
  aussi ces constantes. Les clés localStorage/sessionStorage techniques
  (`dpe-search:*`, `ouestcebien:recherche-draft`) ne sont volontairement
  **pas** dérivées de `BRAND_NAME` — ce sont des identifiants internes, pas
  de la marque visible, et les renommer casserait la compatibilité avec les
  navigateurs des utilisateurs existants (même choix que lors du rebrand
  dpe-search -> Ouestcebien).


## Historique (consignes antérieures, toujours valides)

- **Signature DPE** : UNE requête ADEME avec **fenêtre de lecture [n − 0,5 ; n + 1,0[** sur la conso et sur le GES (borne haute exclue : syntaxe `[a TO b}`, vérifiée sur l'API réelle), sans repli conditionnel (cf. `lib/ademe.ts`, `lib/reading-window.ts` : la MÊME règle sert à la requête et au scoring). Raison : l'ADEME stocke la conso en décimales (~47 % des DPE) et l'annonce affiche un entier ARRONDI (148,4 → 148) ou TRONQUÉ (148,9 → 148). Cas réel : annonce Bien'ici 148 / 32, DPE 2613E1359986W (39 rue Émile Duclaux, 13004) à 148,9 / 32,1, hors de l'ancienne fenêtre ±0,5 donc jamais remonté. Lignes ADEME Marseille avant → après : SeLoger 172/26 35 → 52 ; Figaro 177/29 31 → 42 ; Bien'ici 148/32 203 → 252. Dans la fenêtre, conso et GES sont « confirmés » (sans effet sur le niveau ni le classement) ; la valeur exacte du DPE est affichée dans le détail de la carte.
- **Volume** : l'enrichissement BDNB reste plafonné à 25 clés distinctes par recherche ; après niveaux et classement, seules les 100 meilleures adresses sont enregistrées et affichées (`keepBestAddresses`, `lib/group.ts`). « 100 meilleures adresses sur N » n'est affiché que juste après la recherche (N passé en `?total=`, pas stocké : pas de colonne).
- `nb_log_rnc` (registre copropriétés) prime sur `nb_log` (estimation
  géométrique BDNB) pour tout ce qui touche au nombre de lots — encodé dans
  `lib/bdnb.ts::BdnbEnrichment.nbLots`.


## Fiabilité du moteur (niveaux de confiance, regroupement, quota BDNB)

- **Critères** (`lib/scoring.ts`) : chaque critère saisi est *confirmé*, *contredit* ou *non vérifié*. Une donnée absente n'est jamais « réussie » : le critère est non vérifié et sort du score. Conso et GES sont des pré-filtres de la recherche (jamais discriminants) ; sont discriminants : surface (trois bandes, ci-dessous), date du DPE, année de construction (±1 an). L'étage n'est jamais un filtre (la requête ADEME ne l'envoie pas) et **ne contredit jamais** : le DPE le laisse à 0 par défaut dans ~90 % des appartements (mesure ADEME, Marseille : 89,1 % à 0, 6,3 % non renseignés, 4,5 % ≥ 1). Règles (`etageIndicator`, libellés dans `COPY.results.etage*`) : annonce ≥ 1 et DPE égal non nul → critère **confirmé** « Étage N confirmé » (non discriminant) ; annonce 0 et DPE 0 → **non vérifié** « Rez-de-chaussée dans l'annonce et le DPE (valeur fréquente par défaut) » ; DPE 0 et annonce ≥ 1 → non comparable (ligne d'information) ; DPE non nul et différent → **non vérifié** « Étage : N dans l'annonce, M dans le DPE, souvent peu fiable » ; DPE d'immeuble → non comparable ; DPE sans étage → « Étage absent du DPE » ; annonce sans étage → « Étage non renseigné » (sur chaque carte ; le bandeau continue de conseiller de l'ajouter). Effet : aucun sur le niveau, sur `evidenceWeight` ni sur `applyUniquenessRule` ; seul un étage **confirmé** passe avant les autres à niveau égal, après le nombre de critères confirmés (étage exclu du décompte) et l'écart de surface, juste avant le départage par date du DPE. L'étage du DPE est stocké dans `dpe_candidate.ademe_etage` (migration `20261208_dpe_etage_ademe.sql`) ; les anciennes recherches affichent « non renseigné ».
- **Niveaux** : « Peu probable » si un critère saisi est contredit ; « Très probable » si rien n'est contredit et qu'un critère discriminant est confirmé (jamais l'étage, même confirmé) ; « Possible » sinon. Chaque carte affiche les critères confirmés / contredits / non vérifiés.
- **Date du DPE** : colonne `dpe_search_query.date_dpe`, champ « Date du DPE » dans les détails de l'annonce et dans « Affiner les filtres » (recalcul immédiat). Confirmée si l'une des trois dates ADEME (établissement, visite du diagnostiqueur, réception) correspond. Ce n'est pas un filtre qui retire des candidats : s'ils ne correspondent pas, la page le dit (« Aucun DPE de cette date n'est dans la base ADEME. », même quand tous les candidats sont « Peu probable ») avec un bouton **« Relancer sans la date »** qui retire la date des filtres (recalcul immédiat des niveaux, sans nouvelle requête).
- **Année de construction** : `anneeConstructionMax` (nom de colonne historique conservé) porte désormais l'année du bâtiment, comparée à ±1 an. Sources : BDNB, sinon `annee_construction` ADEME, sinon seulement `periode_construction` ADEME (période compatible = non vérifié ; incompatible = contredit).
- **Surface en trois bandes** (`surfaceCriterion`, `SURFACE_CONFIRM_TOLERANCE` 2 %, `SURFACE_NEAR_TOLERANCE` 8 %) : écart ≤ 2 % → *confirmée* ; 2 à 8 % → **« proche »** (libellé « surface proche : 51,2 m² dans le DPE ») : statut *non vérifié* avec `near: true`, ni confirmée ni contredite ; > 8 % → *contredite* (« ce logement : 60,9 m² »). Impact sur les niveaux (aucune règle nouvelle, c'est le statut « non vérifié » qui joue) : une surface « proche » ne rend jamais « Peu probable » (rien de contredit) et ne peut JAMAIS rendre « Très probable » à elle seule (seul un critère discriminant *confirmé* le fait) ; sans autre critère confirmé, le candidat est « Possible » ; avec une date confirmée, « Très probable » vient de la date. Tri : à contredits égaux, la surface la plus proche passe avant. Sous-titre « aucune ne correspond à … » : la surface n'est nommée (et la date tue) que si elle écarte vraiment — aucune adresse ne la confirme, au moins une la contredit et aucune n'est « proche ». Cas réel : annonce 54,98 m², DPE 51,2 m² = 6,9 % d'écart → « proche ». Bandeau gris : il cite la surface du DPE de la **meilleure adresse affichée** (la première de la liste) : « Aucun logement ne correspond exactement à cette surface (±2 %). Sur la meilleure adresse : 51,2 m² dans le DPE. » ; sans surface connue pour elle, l'ancien texte.
- **Pré-classement avant le plafond BDNB** (`comparePreRank`, `evidenceWeight`, `app/api/queries/route.ts`) : seules `BDNB_ENRICHMENT_LIMIT` = 25 clés sont enrichies ; la fenêtre élargie ajoute ~25 % de lignes, le vrai bien ne doit pas être éliminé avant. Ordre : (1) moins de critères contredits ; (2) plus de preuve : date confirmée 3 > surface ±2 % 2 > surface « proche » 1 = année confirmée 1 (conso et GES : 0) ; (3) écart de surface le plus faible ; (4) plus de critères confirmés ; puis ordre d'arrivée ADEME. Test (`tests/scoring.spec.ts`) : 60 lignes à surface exacte sans date + le vrai bien (date + surface proche) en dernier → il passe premier ; avec l'ancien tri (`compareRelevance`), il tombait au rang ≥ 25.
- **Année en trois bandes** (`anneeCriterion`, `ANNEE_NEAR_YEARS` 5, `ANNEE_PERIODE_NEAR_YEARS` 3). **Deux sources** : l'année de l'annonce est comparée à la BDNB (« Construit en » du BÂTIMENT) ET au DPE (son `annee_construction`, sinon sa PÉRIODE ADEME : seulement ~26 % des DPE Marseille 2025-2026 ont une année précise ; 7 % des « avant 1948 »). Si UNE source la confirme ou est « proche », l'année n'est pas contredite ; elle n'est « contredite » que si TOUTES les sources disponibles la contredisent. Libellé : « année différente : 1904 (BDNB) et 1920 (DPE) » (une seule source : elle seule est nommée). *Année précise* : écart ≤ 1 an « confirmé » ; 2 à 5 ans « proche » (non vérifié, `near`) ; > 5 ans « contredit ». *Période seule* : année dans la période à 1 an près « non vérifiée » ; hors période de 2 à 3 ans « proche » (1950 pour « avant 1948 » : 3 ans après 1947) ; au-delà de 3 ans « contredit » (« année différente : période du DPE avant 1948 »). **Plafond** : une année contredite SEULE (aucune autre contradiction) donne « Possible », jamais « Peu probable » (les annonces donnent souvent une année approximative) ; « Peu probable » reste pour surface / date / niveaux / logements contredits, ou ≥ 2 contradictions. Une année « proche » ne rend jamais « Très probable » à elle seule. Effets : (1) un « Possible » plafonné n'est PAS compté dans la règle d'unicité (seuls les « Très probable » le sont : 3 « Très probable » + 5 plafonnés = titre habituel « 3 adresses très probables ») ; mais sans « Très probable », il compte dans les « Possible » (> 3 → « N adresses possibles » + bandeau) ; (2) le titre « On n'a pas trouvé le bien. » n'apparaît que si TOUTES les adresses sont « Peu probable » : une adresse plafonnée l'empêche ; année et surface contredites → « aucune ne correspond à la surface ni à l'année de construction » ; (3) tri : `contradictionPenalty` — une année contredite seule pèse 0,5 (une autre contradiction 1) pour qu'un « Possible » passe toujours avant un « Peu probable ».
- **Tri** (`lib/group.ts`, `compareRelevance`) : moins de critères contredits, puis plus de critères confirmés, puis surface la plus proche. Plus d'ordre de création.
- **Regroupement** : même `identifiant_ban` + mêmes coordonnées = une carte « N diagnostics » (numéros, date, surface). Le statut Garder/Écarter s'applique à tous les diagnostics du groupe.
- **Quota BDNB** (offre Open, **sans clé**, 120 req/min et plafond mensuel observé de 10 000) : une recherche enrichit au plus 25 candidats (les plus pertinents d'après ADEME), jamais les clés sans numéro de voie (`13204_3495`), une seule requête par clé de bâtiment, cache mémoire 24 h par clé (`lib/bdnb.ts`).
- **Migration** : `supabase/migrations/20261206_dpe_fiabilite_moteur.sql` (colonnes nullables) à jouer **avant** de déployer ce code, sinon `POST /api/queries` échoue.
- **BDNB indisponible** (timeout, 504, quota) : `enrichBuildings` ne lève jamais ; la recherche aboutit (201), les critères BDNB sont « non vérifiés », la page affiche un message, la réponse de l'API porte `bdnbFailures`.
- **Tests de l'écran de résultats** : `tests/resultats.spec.ts` tourne contre un faux backend (`tests/fixtures/mock-backend.cjs` : Supabase en mémoire + ADEME/BDNB simulés, BDNB en 504) via un serveur Next dédié (port 3921, `tests/fixtures/redirect-external-fetch.cjs`). Cas Bien'ici (3 cartes, « 2 diagnostics ») et Boisson (non-régression).

## Finitions de l'écran de résultats

- Aucun candidat « Très probable » ni « Possible » (tous « Peu probable ») : titre « On n'a pas trouvé le bien. » et sous-titre « N adresses ont le même DPE, mais aucune ne correspond à … » (critères contredits pour chaque adresse : `noMatchSubtitle`, `lib/copy.ts` ; quand la surface écarte les adresses — aucune ne la confirme, au moins une la contredit — seule la surface est nommée, jamais la date : une date comparée à des logements déjà écartés par leur surface ne dit rien). Sinon titre et sous-titre habituels. Le titre est calculé dans `ShortlistView` (la date reste corrigeable en direct).
- Pastilles du haut : conso, GES, étage (« Rez-de-chaussée » pour 0), surface, année, date du DPE, code postal.
- Bloc bâtiment : seules les valeurs présentes, alignées à gauche. Titre de carte : rue seule (`streetOnly`).
- Année de construction : nouvelle colonne `dpe_search_query.annee_construction` (migration `20261207_dpe_annee_construction.sql`, à jouer avant le déploiement). L'ancienne `annee_construction_max` (« construit avant X ») n'est plus lue ni écrite : les anciennes recherches s'affichent sans année, sans effet sur le scoring ni sur « Modifier la recherche ».

## « Modifier la recherche » (?queryId=…)

Ouvre `?step=edition` : un seul écran avec tous les critères préremplis (conso, GES, type de bien, étage — 0 = rez-de-chaussée, masqué pour une maison —, lieu (chips de codes postaux), surface, tolérance, étages de l'immeuble, logements, année, date du DPE, annonce, notes) et « Relancer la recherche ». Valider crée une NOUVELLE recherche (POST /api/queries) ; l'ancienne reste dans l'historique avec ses statuts Gardée / Écartée. Retour = `router.back()` (résultats d'origine). Test : `tests/resultats.spec.ts`.

## Règle d'unicité et finitions (résultats trop optimistes)

La règle ne porte que sur les correspondances **directes** : les résultats obtenus par consommation recalculée sont plafonnés à « Possible » (`NIVEAU_MAX_CONSO_RECALCULEE`), ni comptés ni rétrogradés. Ils comptent en revanche dans les « Possible » du titre (plus de 3 sans « Très probable » : « N adresses possibles »).

- **« Très probable » seulement si au plus 3 adresses l'atteignent** (`applyUniquenessRule`, `lib/group.ts`, adresses distinctes, évaluée sur la liste affichée donc recalculée avec les filtres / la date). Au-delà, toutes passent « Possible » (ordre inchangé). Si plus de 3 adresses au meilleur niveau « Possible » : titre neutre « N adresses possibles » + bandeau « N adresses correspondent à tes critères. Ajoute l'arrondissement, la date du DPE, l'année ou l'étage pour les départager. » ; sous-titre limité à l'arrondissement.
- Tous « Peu probable » : le sous-titre nomme les critères ; le bandeau « Aucun logement ne correspond à cette date / surface » n'est plus affiché.
- Adresse sans numéro de voie : titre « Avenue Rampal (numéro non précisé) », phrase d'aide, marqueur de carte en pointillés (`data-approx`) et popup « Position approximative ».
- Ligne « dans le DPE » : seulement les valeurs (conso, GES) qui diffèrent de celles saisies.
- Date du DPE avant juillet 2021 ou dans le futur : avertissement non bloquant à la saisie (`dpeDateWarning`).
- « Toute la ville » choisie : le champ de lieu est bloqué et dit « Pour choisir des codes postaux précis, retire « Toute la ville ». » (ancien « Décoche pour choisir des arrondissements », remplacé par le parcours France entière, cf. ci-dessous).
- Garde-fou de volume : GES ou surface requis pour lancer une recherche (la conso seule peut dépasser 2 000 lignes) ; l'étage n'est plus exigé.

## Import par capture d'écran

### Champ de collage (accueil)

Le flux repose sur une capture de la fenêtre « Performance énergétique » de l'annonce ; le collage du texte de l'annonce n'existe plus (le texte saisi à la main passe par « Je saisis les valeurs moi-même », lien toujours visible sous la zone).

1. **Zone** (`data-testid="capture-dropzone"`, ≈ 160 px, bordure en pointillés) : conteneur `role="group"` (`aria-label` « Zone de collage de la capture »), `tabindex="0"` pour recevoir le focus et l'événement `paste`, focus visible. Le seul vrai `<button>` à l'intérieur est « ou choisis un fichier » (ouvre l'input file) ; un clic ailleurs dans la zone lui donne seulement le focus ; Entrée / Espace sur la zone ouvrent le sélecteur. Survol/focus : bordure pleine + fond teinté. Texte « Clique ici, puis colle ta capture (Ctrl+V / ⌘V) » + lien discret « ou choisis un fichier ». Événement `paste` écouté sur la zone (premier `clipboardData.items` de type `image/*`) et, pour le confort, sur la page entière (images seulement). Glisser-déposer et `<input type=file accept="image/*">` alimentent le même flux. Presse-papiers sans image : message « Aucune image dans le presse-papiers. Copie d'abord ta capture. » sous la zone, sans la bloquer.
2. **Mobile** (`@media (pointer: coarse)`) : le bouton « Choisir une photo ou une capture » est mis en avant, la phrase Ctrl+V et le lien fichier sont masqués.
3. **Aperçu avant analyse** : à la réception, la zone est remplacée par la miniature (URL d'objet locale, `max-height` 240 px, `object-fit: contain`) avec « Chargement de l'image… » jusqu'au décodage (`onload`), puis une pause de 400 ms (`PREVIEW_PAUSE_MS`) et l'analyse démarre seule.
4. **Analyse** : la miniature reste, barre de progression et libellés d'étape (« Lecture de la capture… » puis « Vérification des valeurs… », via `onStage` de `readCapture`) ; le bloc a une hauteur fixe (aucun saut de page). « Changer d'image » est disponible à tout moment : il annule la lecture (`AbortSignal` → worker Tesseract terminé, jeton de travail qui ignore tout résultat tardif) et rend la zone.
5. **Résultat** : récap habituel avec la miniature réduite pour comparaison. Échec (aucun diagnostic, image illisible, fichier non image) : message existant, miniature conservée, « Changer d'image » proposé.
6. **Invariants** : l'image n'est ni envoyée ni stockée ; l'URL d'objet est révoquée au remplacement et au démontage ; parseur, moteur et CSP inchangés. Annonces `aria-live` (image reçue, analyse en cours, terminée, erreur, image retirée).

Aide « Comment faire ? » : « Sur l'annonce, clique sur l'étiquette du DPE pour ouvrir la fenêtre "Performance énergétique"… » (schéma SVG dessiné pour l'occasion). Puis une entrée par portail (Bien'ici, SeLoger, Figaro Immobilier) : sur SeLoger et Figaro les lettres seules ne suffisent pas, il faut ouvrir le détail chiffré (« Voir plus » / « Voir en détails le bilan énergie »). Tous les textes sont dans `lib/copy.ts` ; un test Playwright échoue si « Colle le texte » ou « texte de l'annonce » réapparaît dans une page affichée ou dans les métadonnées. Récap capture : voir `docs/import-capture.md`.

Captures d'écran : `docs/img/import-capture-*.png`.

Captures du champ de collage : `docs/img/capture-zone-avant-*.png` (avant) et `docs/img/capture-zone-apres-*.png` (après).

## Reprise après connexion

Une recherche lancée sans session est mise en attente (brouillon `resume` en sessionStorage, toutes les réponses) puis `/login?next=/recherche`. À l'issue de la connexion (lien `/auth/confirm` ou code `verifyOtp`), la destination `/recherche` reçoit `?connecte=1` (`withConnected`, `lib/safe-redirect.ts`).

- **Recherche en attente** : le parcours ne montre plus « Dernière étape ». Écran de transition `?step=reprise` (`ResumeStep`) : titre « Te voilà <connecté> ! » (surlignage jaune), « On reprend ta recherche là où tu l'avais laissée. », une ligne « Ta recherche : 177 kWh/m²/an · 29 kg CO₂/m²/an · Marseille 4e », barre de progression discrète, bloc de hauteur stable, annonce `aria-live`. Aucun champ ni bouton « Retour ». La recherche est relancée automatiquement une seule fois (`POST /api/queries`).
- **Résultats** : au premier affichage après une reprise, bandeau discret et fermable (`WelcomeBanner`) : « Bienvenue sur Where is le bien ? Ta recherche est enregistrée dans ton espace. » Rien sur les quotas. Drapeau sessionStorage `ouestcebien:bienvenue` posé par la reprise, lu **et effacé** au montage : jamais réaffiché au rechargement ni à une relance manuelle.
- **Pas de recherche en attente** : `/recherche?connecte=1` redirige vers `/?connecte=1` ; l'accueil affiche « Te voilà connecté ! » au-dessus de la zone de dépôt, puis nettoie l'URL.
- **Échec de la reprise** (erreur moteur, réseau, validation) : écran « Dernière étape », message « La recherche n'a pas pu être relancée… » et bouton « Relancer la recherche ».
- **Inchangé** : utilisateur déjà connecté qui lance une recherche (pas de `connecte=1`, donc ni transition ni bandeau).
- Textes dans `lib/copy.ts` (`COPY.reprise`). Tests : `tests/reprise.spec.ts`. Captures : `docs/img/reprise-avant-*.png` et `docs/img/reprise-apres-*.png`.
- **Autre navigateur / autre onglet** : le lien de l'e-mail pointe vers `/auth/confirm` (page « Confirme ta connexion », bouton « Me connecter », vérification `verifyOtp({ token_hash, type })` au clic seulement) et marche dans n'importe quel navigateur. Le brouillon (sessionStorage) n'y existe pas ; les critères (liste blanche, bornes, taille limitée — `lib/resume-criteria.ts`) voyagent donc dans `next` : reprise puis bienvenue unique. Lien expiré/déjà utilisé : message + « Recevoir un nouveau lien » (critères conservés). Le code à 6 chiffres sert à l'onglet d'origine. Détails, modèles d'e-mail et ordre de déploiement : `docs/auth-setup.md`.

## Finitions avant ouverture

### Légende de la carte (résultats)

`components/CarteLegende.tsx` (textes : `COPY.results.mapLegend`), sous la carte. Elle décrit les **styles réels** des marqueurs (`createMarkerElement`, `components/CarteCandidats.tsx`) : le trait **ne code pas la probabilité**. Marqueur n°1 : plus gros, en couleur d'accent (meilleur rang) ; bord plein : adresse avec numéro, position précise ; **pointillés + halo** : adresse sans numéro de voie, position approximative (milieu de la rue). Ouverte d'office à partir de 1024 px, repliée sur mobile (bouton 44 px, `aria-expanded`).

### Métadonnées, partage et indexation

- Titres : gabarit `<page> — Where is le bien ?` (`app/layout.tsx`), l'accueil garde le titre complet. Titres et descriptions par page dans `COPY.meta` (`lib/copy.ts`) : accueil, `/comment-ca-marche` (nouvelle page, mêmes 3 étapes que la section de l'accueil), parcours `/recherche` (« Ta recherche »), résultats (« Résultats »), connexion, historique. **Jamais de donnée personnelle** (ni critères, ni adresse, ni e-mail) dans ces textes.
- Icônes : `app/icon.svg`, `public/icons/icon-32.png`, `apple-touch-icon.png` (180), `icon-512.png`, manifeste minimal (`app/manifest.ts`). Image de partage `public/og-image.png` (1200×630 : nom en deux couleurs, surlignage jaune, slogan). Tous générés par `node scripts/generate-brand-assets.mjs` (Playwright + police du site) : relancer le script après un changement d'identité.
- **Indexation** : variable `NEXT_PUBLIC_INDEXING_ENABLED` (défaut `false`, lue à la compilation : redéployer après changement ; `lib/seo.ts`).
  - `false` : `noindex, nofollow` sur toutes les pages, `robots.txt` = `Disallow: /`, `sitemap.xml` vide.
  - `true` : pages publiques indexables, `robots.txt` autorise `/` et interdit `/recherche /shortlist /historique /login /auth /logout /api`, `sitemap.xml` = accueil, comment ça marche, pages légales.
  - `/recherche`, `/shortlist/*`, `/historique`, `/login`, `/auth/*` portent **toujours** `noindex` (balise propre à la page), quelle que soit la variable.

### Pied de page et pages légales

`components/SiteFooter.tsx` (dans `app/(app)/layout.tsx` : accueil, connexion, comment ça marche, légales, résultats, historique ; pas sur `/recherche`, parcours immersif) : Mentions légales, Politique de confidentialité, Conditions d'utilisation (`/conditions-utilisation`, nouvelle), Contact. Cibles tactiles ≥ 44 px. **Contact** : `mailto:` si `NEXT_PUBLIC_CONTACT_EMAIL` est défini (variable Vercel, lue à la compilation, format validé dans `lib/site-config.ts`), sinon lien vers `/contact`. Les quatre pages (`LegalPlaceholder`) affichent « Page en cours de rédaction. » en attendant les textes ; elles suivent l'interrupteur d'indexation (noindex par défaut) ; les trois pages légales sont dans le sitemap quand l'indexation est ouverte.

### Pages d'erreur

`components/StatusScreen.tsx` (logo, code en accent, titre, texte, boutons) ; textes dans `COPY.errors`. `app/not-found.tsx` (404 + `notFound()` des pages, ex. résultat d'un autre utilisateur), `app/error.tsx` (erreur serveur/rendu : « Un souci de notre côté », boutons « Réessayer » et « Retour à l'accueil »), `app/global-error.tsx` (dernier filet, erreur du layout racine). Le détail de l'erreur n'est jamais affiché. Particularité : le middleware protège tout par défaut, un visiteur déconnecté qui tape une URL inconnue hors préfixes publics est donc redirigé vers `/login` plutôt que de voir la 404.

### Audit mobile (360 et 390 px)

`tests/audit-mobile.spec.ts` (projet `mobile-audit`, faux backend) parcourt 11 écrans (accueil, zone de collage, récap OCR, questions, détails, édition, reprise, résultats liste et carte, connexion, confirmation) à 360 et 390 px et échoue sur : débordement horizontal, élément hors écran, texte tronqué, cible tactile < 44 px (liens en ligne dans un texte exemptés). `AUDIT_SHOTS_DIR=<dossier>` enregistre une capture pleine hauteur par écran. Corrections : logo, « Connexion », « Se déconnecter », « Mes recherches », « Comment faire ? », « Je saisis les valeurs moi-même », « Modifier la recherche », résumés « Affiner les filtres » / « Ajouter des détails », curseurs de filtres, liens secondaires du parcours, boutons de zoom/boussole et « i » d'attribution de la carte : tous à 44 px minimum (`app/globals.css` pour MapLibre). Captures avant/après : `docs/audit-mobile/`. Limite connue : une capture pleine page Playwright peut réinitialiser l'émulation tactile ; l'audit passe donc avant la capture.

### Accessibilité (axe)

`tests/accessibilite.spec.ts` (`@axe-core/playwright`, règles WCAG 2.0/2.1 A et AA) sur les pages publiques : accueil, connexion, comment ça marche, mentions légales, confirmation de connexion. Les violations `serious` / `critical` font échouer le test ; `moderate` / `minor` sont listées en avertissement sans faire échouer la suite. Contrôle de focus clavier visible (contour ou anneau à chaque tabulation) sur accueil, connexion, comment ça marche. Résultat actuel : aucune violation. Restent « à vérifier à la main » (axe ne tranche pas) : contraste du texte encre sur le surlignage jaune (`Highlight`, dégradé), calculé à ≈ 12:1.

### Titre des résultats : règle

Calculé côté client dans `components/ShortlistView.tsx` sur les adresses **affichées** (`ranked` : après « Affiner les filtres » et « Écarter »), donc il suit ces changements. Niveau de chaque adresse : `scoreCandidate` puis règle d'unicité (`lib/group.ts`). Textes et fonctions : `lib/copy.ts` (`COPY.levelAdjective`, `levelCount`, `dominantDistrict`, `resultsSubtitle`).

- **Meilleur niveau** = Très probable > Possible > Peu probable parmi les adresses affichées ; N = nombre d'adresses de ce niveau.
- **Toutes « Peu probable »** → titre « On n'a pas trouvé le bien. », sous-titre « N adresses ont le même DPE, mais aucune ne correspond à … ».
- **Plus de 3 adresses « Possible »** (meilleur niveau) → titre « N adresses possibles » + bandeau jaune « N adresses correspondent à tes critères. Ajoute … pour les départager. » (inchangés, N = adresses affichées du meilleur niveau) ; sous-titre = arrondissement seul s'il est dominant, sinon aucun.
- **Sinon** → titre « Le bien is in the quartier ! » ; sous-titre « [Marseille 4e · ]N adresse(s) très probable(s) | possible(s) | peu probable(s) », selon le meilleur niveau (accord singulier/pluriel). Plus aucun « probable(s) » appliqué à un autre niveau. (Le cas « peu probable » est couvert par le titre « On n'a pas trouvé le bien. ».)
- **Arrondissement** : ajouté seulement si au moins 90 % (`DISTRICT_SHARE_MIN`) des adresses du meilleur niveau affichées sont dans le même arrondissement ; même règle en mode « Tout Marseille » ; jamais dans le titre.
- Tout écarté : ni sous-titre ni décompte. La ligne « 100 meilleures adresses sur N » est inchangée.

Exemples réels (parcours complet sur le faux backend, `tests/titre-resultats.spec.ts`), avant → après :

| Cas | Avant | Après |
|---|---|---|
| 130 adresses trouvées, 3 « Très probable » dans le 3e | Marseille 3e · 100 adresses probables | Marseille 3e · 3 adresses très probables |
| 100 adresses 70/20/10 sur 3 arrondissements, 2 à la bonne surface (79 résultats) | 79 adresses probables | Marseille 4e · 2 adresses très probables |
| 100 adresses 70/20/10, 24 « Possible » | titre 24 adresses possibles, sans sous-titre | inchangé (24 répartis sur 3 arrondissements, < 90 %) |
| 91 adresses sur 100 dans le 4e, toutes « Possible » | titre 100 adresses possibles, sans sous-titre | titre inchangé, sous-titre « Marseille 4e » |
| 6 adresses (1er, 6e, 8e) dont on écarte 4 | titre figé « 6 adresses possibles » avec 2 cartes | 6 → 5 → 4 « adresses possibles », puis « Le bien is in the quartier ! » + « 3 adresses possibles », puis « Marseille 1er · 2 adresses possibles » |

## Énergie finale (kWh/an)

Champ facultatif (capture d'écran, « Pour affiner », lien de reprise `rf`). Le moteur compare la valeur saisie à `conso_5_usages_ef` (total annuel ADEME) : **confirmée à ±1 kWh/an**, sinon non vérifiée — **jamais contredite** (une annonce peut afficher l'énergie primaire ou un arrondi). Poids 2 au pré-classement BDNB, toujours après la pénalité de contradiction : elle ne remonte jamais une surface contredite. Lorsque énergie finale **et** date sont confirmées, une année seule contredite ne plafonne plus à « Possible ». Détail de carte : « 7415,4 kWh/an d'énergie finale dans le DPE ». Migration : `supabase/migrations/20261209_dpe_energie_finale.sql` (à jouer à la main avant déploiement).

**Validation de l'énergie finale** (`lib/energie-finale.ts`, une seule définition) : entier entre 200 et 100 000, sans contrainte SQL — la validation applicative couvre : schéma de `/api/queries`, schéma OCR strict, parseur, brouillon `sessionStorage` (relu comme du JSON non contrôlé), lien de reprise. À la SAISIE (champ, API, brouillon), espaces tolérés et décimales ARRONDIES (« 7415,4 » → 7415, 7415.6 → 7416) ; le lien de reprise `rf` est STRICT (entier seul : toute autre forme invalide l'ensemble des critères).

- **Récap capture** : le bandeau « à vérifier » cite ses champs (« à vérifier : Consommation, Émissions GES. Valeurs déduites… ») ; la ligne « Énergie finale totale annuelle » indique l'unité et un exemple (« kWh/an (ex. 7 415, le total du logement, pas par m²) »).
- **Récap capture, micro-polissages** : quand le bandeau « Je n'ai pas pu lire la consommation / le GES » est affiché, la ligne « non lu — on te le demandera ensuite » n'est plus répétée sous la consommation et le GES (elle reste sous le lieu et le type de bien non lus). Le champ « Date du DPE » est plus large (`w-44`, ~176 px ≥ ~153 px nécessaires) : à 375 et 530 px l'année n'est plus coupée par l'icône calendrier (test Playwright : largeur du champ ≥ largeur du texte « jj/mm/aaaa » le plus large + marges + icône).


## Nombre d'étages de l'immeuble (« Étage 5/6 », « 3e étage sur 4 »)

**Un seul champ : « Nombre d'étages de l'immeuble (facultatif) », avec l'aide « Si l'annonce dit 3e étage sur 4, mets 4 ».** Il remplace, dans « Ajouter des détails », « Modifier la recherche » et le récap de capture, les deux anciens champs « Nb niveaux max de l'immeuble » (plafond) et « Nombre de niveaux de l'immeuble, au total ». N est un nombre d'étages, pas un plafond. Colonne `dpe_search_query.nb_niveaux` (champ `nbNiveaux`, migration `supabase/migrations/20261210_dpe_nb_niveaux.sql`, à jouer à la main ; sans elle, repli `degraded: ['nbNiveaux']`). **Anciennes recherches** : la colonne `nb_niveau_max` (plafond, critère `niveaux`, « Immeuble de N niveaux max ») est conservée et toujours lue au scoring et à l'affichage de leurs résultats, mais l'interface ne l'écrit plus : « Modifier la recherche » d'une ancienne recherche qui n'avait que le plafond le reprend dans l'unique champ d'étages (le total gagne si les deux existent) et la nouvelle recherche n'enregistre que `nb_niveaux`. L'API accepte encore `nbNiveauMax` (anciens onglets).

- **Lecture (capture)** : « Étage 5/6 » / « Étage : 5 sur 6 » → 6, **lu** (`ancre`) ; « 4e étage (sur 10) » → 10, **à vérifier** (`repli` : on ne sait pas ce que compte « sur N ») ; « (sur N) » seul sur sa ligne n'est retenu que si un étage a été lu ; N inférieur à l'étage, ou hors 1..60, est ignoré ; les lignes « nombre d'étages… » / « immeuble de… » ne comptent pas.
- **Critère `niveauxTotal`** (jamais discriminant, libellé « Immeuble : 4 étages dans l'annonce, 5 niveaux dans la BDNB ») : la BDNB compte le rez-de-chaussée, d'où la tolérance d'un niveau (annonce sans rez-de-chaussée : 4 étages = 5 niveaux BDNB). **Écart d'un niveau au plus** (BDNB dans [N−1 ; N+1]) : **confirmé**, jamais contredit. **Écart de 2 ou plus, dans un sens comme dans l'autre** : **non vérifié** (« non comparable »), jamais contredit pour cela : une BDNB plus haute ne rend aucune adresse « Peu probable ». **Contredit seulement si c'est impossible** : la BDNB donne moins de niveaux que l'étage saisi. BDNB absente : **non vérifié**. Comportement inchangé par rapport à avant ce champ unique (seul le libellé et la tolérance d'un niveau dans les deux sens sont ceux décrits ici).
- **Récap** : ligne « Nombre d'étages de l'immeuble » avec l'aide (lue / à vérifier, ou sous « Pour affiner » si non lue) ; détails : champ facultatif ; lien de reprise : paramètre `rn` (entier 1..60, inchangé : le plafond n'a jamais voyagé dans le lien) ; brouillon, historique : rien à changer (l'historique n'affiche pas les niveaux). Un brouillon sans fiabilité pour un champ le traite comme non lu.
- **Articulation avec le curseur « Nb niveaux ≤ »** des résultats : le curseur reste un filtre d'affichage côté client (masque les adresses dont le nombre de niveaux BDNB dépasse la valeur, défaut = maximum des données) ; il ne modifie ni la note ni le critère. Un candidat confirmé par `niveauxTotal` peut donc être masqué si le curseur est descendu en dessous de son nombre de niveaux.


## DPE d'immeuble entier

Certains DPE ADEME concernent l'immeuble entier (`type_batiment` « immeuble », ou seule `surface_habitable_immeuble` renseignée : `detectPortee`, `lib/ademe.ts`). Ils ne disent pas quel appartement est le bon. Traitement :
- **Gardé, jamais écarté par la surface** : ni le post-filtrage ADEME (`searchDpe`), ni le curseur de tolérance de surface côté client ne le masquent.
- **Surface non comparable** : critère « DPE de l'immeuble entier (480 m²) », **non vérifié** (ni confirmé ni contredit) ; pas de tri par écart de surface.
- **Niveau** : classé avec les autres, mais **plafonné à « Possible »** sans date de DPE confirmée (la date confirmée lève le plafond ; une date contredite reste « Peu probable »).
- **Carte** : pastille « DPE d'immeuble » + « Ce diagnostic concerne l'immeuble entier : il ne dit pas quel appartement est le bon. ».
- **Stockage** : colonne facultative `dpe_candidate.ademe_portee` (migration `20261211_dpe_portee.sql`, à jouer à la main). Absente : insertion sans elle, `degraded: ['portee']`, note « Le type de DPE… n'a pas pu être enregistré » ; les anciens candidats (`null`) sont traités comme des logements.
- **Surface** : libellé « Surface : DPE de l'immeuble entier (2859,3 m²), non comparable ».
- **Étage** : « Étage : non comparable (DPE d'immeuble) » (`status: 'non_comparable'`), jamais « différent » ni « absent » — un DPE d'immeuble n'a pas d'étage, un éventuel « 0 » n'est qu'une valeur par défaut. Il n'est ni critère ni départage pour un DPE d'immeuble.
- **Ordre** : à contradictions égales, un DPE d'immeuble passe **après** les logements (`compareRelevance`, `comparePreRank`), même avec plus de critères confirmés.
- **Hors règle d'unicité** : les groupes « immeuble » ne comptent ni dans le seuil de 3 adresses « Très probable » (`applyUniquenessRule`), ni dans le niveau / nombre d'adresses du titre (`ShortlistView`), et ne sont pas rétrogradés.
- **Dates futures** : `sanitizeAdemeDate` ignore les dates postérieures à demain (« 9999-12-31 », visites 2027+ : 4 et ~55 lignes en France).
- **Pastille « Immeuble de N étage(s) »** de la rangée de critères : singulier à 1 (« Immeuble de 1 étage », « Immeuble de 2 étages »).

- **Départage final** (`compareTieBreak`, `lib/scoring.ts`) : quand deux adresses ont le même niveau, les mêmes preuves et le même écart de surface (ou aucune surface saisie), le DPE le plus récent passe d'abord (un bien en vente porte en général un diagnostic récent ; sans date, après), puis le numéro ADEME croissant. Le classement ne dépend plus de l'ordre d'arrivée des lignes ADEME. Le même départage clôt le pré-classement avant le plafond BDNB.
- **Bandeau « Ajoute la surface pour départager. »** (`add-surface-notice`) : 2 ou 3 adresses au meilleur niveau « Possible » et aucune surface saisie, avec le lien « Modifier la recherche ». Au-delà de 3, le bandeau « N adresses correspondent à tes critères » le dit déjà.

- **Données du bâtiment (BDNB) à la demande** : `POST /api/queries` n'appelle JAMAIS la BDNB (classement sur l'ADEME seule, résultats immédiats). Sur la page de résultats, « Affiner avec les données du bâtiment » enrichit jusqu'à 25 bâtiments (pré-classement `comparePreRank`, `lib/enrich-plan.ts`) et recalcule le classement ; « Voir le bâtiment » sur une carte = 1 seule requête. Si une année, un nombre de niveaux ou de lots est saisi, le bandeau « Tu as indiqué … : applique-les pour affiner. » porte le bouton. Route : `POST /api/queries/[id]/enrich` (`candidateId` facultatif). Un candidat déjà enrichi (`bdnb_enriched_at`, y compris « absent de la BDNB », daté) n'est jamais réinterrogé. Un ÉCHEC (504, 429 persistant) n'est JAMAIS enregistré (ni données, ni « absent », ni date) : message « Données du bâtiment indisponibles, réessaie. » et réessai possible, les erreurs ne sont pas non plus mises en cache. 429 : nouvel essai espacé (Retry-After, sinon délai croissant, plafonné à 5 s ; `BDNB_RETRY_DELAY_MS`), 2 nouveaux essais au plus, puis arrêt des requêtes restantes et message « Trop de demandes aux données du bâtiment en ce moment : réessaie dans une minute. ».

- **Reprise des infos de bâtiment (« Modifier la recherche »)** : à la création d'une recherche, `POST /api/queries` relit (sans migration, sans appel BDNB) les candidats déjà enrichis du MÊME utilisateur — la RLS `dpe_candidate_select_own` limite la lecture à ses recherches (`lib/building-reuse.ts`). Même bâtiment = même `identifiant_ban` (INSEE + adresse) ; seulement les lignes datées (`bdnb_enriched_at`) de moins de 30 jours ; « absent de la BDNB » daté est repris, un échec (jamais enregistré) ne l'est jamais. La date d'origine est conservée (pas de prolongation). Les données reprises comptent comme enrichies (affichage + critères année / niveaux / lots) ; mention « Reprises de ta recherche précédente » quand `bdnb_enriched_at` est antérieure à la création de la recherche. « Affiner » / « Voir le bâtiment » ne concernent que les bâtiments non enrichis.

- **Pages légales** : `/mentions-legales`, `/confidentialite`, `/cgu` (ancienne `/conditions-utilisation` : redirection permanente, `next.config.mjs`). Texte repris du document source dans `components/legal/content.tsx` ; gabarit (titre, sommaire à ancres, sections) dans `components/legal/LegalPage.tsx`. Éléments variables dans `lib/legal.ts` : une valeur `null` (date de publication, nom commercial, médiateur) ou `offrePayante: false` fait OMETTRE le passage concerné — jamais de crochet ni de « à confirmer » en production. La section « Points à confirmer » du document source n'est pas publiée. Pied de page (liens + mention des sources) sur toutes les pages du groupe `(app)` et sous le parcours `/recherche` ; ligne « En continuant, tu acceptes les CGU et la politique de confidentialité » sous le formulaire de connexion. Indexation : suit `NEXT_PUBLIC_INDEXING_ENABLED` (noindex par défaut, pages dans le sitemap quand ouverte).

## Fondations « France entière » (PR A, sans changement du parcours)

- **Parcours inchangé** : l'écran « quartier » reste celui de Marseille (16 arrondissements, « Tout Marseille »), `lib/arrondissements.ts` (léger, client). La table France entière `lib/communes.ts` (JSON de ~1,2 Mo, **serveur seulement**) alimente la validation des codes postaux de `POST /api/queries` (400 « Code postal inconnu : … »), le repli INSEE de l'ADEME et, plus tard, la saisie assistée. Voir `docs/donnees-codes-postaux.md`.
- **Schéma** : `codesPostaux` accepte n'importe quel code postal (5 chiffres, 5 au plus ; l'ancien parcours Marseille garde jusqu'à 16 arrondissements) ; `typeBien` (`maison` | `appartement` | absent) filtre `type_batiment` côté ADEME (maison : sans immeuble ; appartement : avec les DPE d'immeuble). Colonne facultative `type_bien` (migration `20261212_dpe_type_bien.sql`) : absente, la recherche aboutit quand même (`degraded: ['typeBien']`, sans bandeau).
- **Liste tronquée** : l'ADEME est lue par pages de 2 000 lignes, 6 000 au plus ; au-delà, la réponse porte `truncated: { total, read }` et la page de résultats affiche « Cette recherche correspond à N diagnostics : seuls les premiers ont été lus… » (`data-testid="truncated-notice"`, paramètre d'URL `truncated`, comme `degraded`).
- **Carte** : plus de centre fixe sur Marseille ; centre de départ = barycentre des adresses du premier code postal (`lib/map-center.ts`), sinon de toutes les adresses, sinon le centre de la France ; le `fitBounds` cadre ensuite.
  - **Position exploitable** (`lib/geo-france.ts`, `validPosition`) : couple fini, non nul, dans l'emprise de la France (France hexagonale + DOM/COM, rectangles larges : écartent (0, 0), le golfe de Guinée, l'Atlantique, l'Afrique, Londres ; n'écartent pas la Belgique, la Suisse ni le nord de l'Espagne). Les adresses non géocodées de l'ADEME (x = y = 0, `_geopoint` du golfe de Guinée : 4 % à Clermont-Ferrand) dézoomaient la carte sur l'Europe et l'Afrique via `fitBounds` ; leurs repères étaient les pointillés (adresse sans numéro) à (0, 0). Le contrôle est appliqué à la lecture de l'ADEME, à la lecture d'un candidat enregistré (`candidateFromRow` : les anciennes positions du golfe de Guinée sont lues comme absentes), dans `initialMapCenter`, dans les repères et dans le cadrage.
  - **Liste** : ces candidats restent listés, avec « Position non disponible sur la carte » et un bouton « Voir sur la carte » inactif.
  - **Aucun candidat localisable** : la carte part du centre de la commune (BAN `type=municipality`, côté serveur, `municipalityCenter`, mis en cache 24 h), sinon de la France entière. L'état de la caméra est exposé en `data-center` / `data-zoom` sur `[data-testid=map]`.
- **BDNB** : l'INSEE est le préfixe de `identifiant_ban` ; pour une maison, le bâtiment « Résidentiel individuel » est choisi quand la BDNB en renvoie plusieurs ; requêtes limitées à 15 s, appel limité à un budget de 40 s.

## Parcours de saisie « France entière » (PR B : maisons et appartements)

- **Étapes** : `typebien` → `conso` → `ges` → `etage` → `lieu` → `surface` → `details`. `?step=quartier` (ancien nom) ouvre `lieu`. Toujours une seule question à la fois ; les questions déjà répondues (capture, texte collé, reprise) sont sautées, y compris le type de bien.
- **« Maison ou appartement ? »** : deux boutons (« Une maison », « Un appartement ») qui valident et avancent d'un clic, plus « Peu importe » discret en dessous (aucun filtre de type, comportement historique). Alimente `typeBien` (`maison` | `appartement` | `null`). Une recherche d'avant ce choix, rouverte ou reprise par lien, est traitée comme « Peu importe » ; un brouillon sans type redemande la question.
- **« Où est le bien ? »** (`components/LieuPicker.tsx`) : champ « code postal ou commune », un chip par code postal choisi avec sa commune (« 13004 Marseille 4e »), cinq codes au plus (au-delà, le champ est bloqué et dit « Cinq codes postaux au plus. Retire-en un pour en ajouter un autre. »). Accents, tirets et ST/SAINT indifférents (`normalizeSearch`). Un code postal multi-communes (77700) propose chaque commune. **« Toute la ville »** : pour une commune à plusieurs codes postaux, en tête de liste ; Marseille = `chercherToutMarseille` (aucun code envoyé, comme avant), Paris et Lyon = tous leurs codes postaux (21 et 9, autorisés au-delà de 5 par `withinOneBigCity`, un seul chip « Toute la ville : Paris »), autre ville (≤ 5 codes, ex. Bordeaux) = un chip par code. Une ville de plus de 5 codes hors Paris, Lyon, Marseille (Toulouse : 6) n'a **pas** de « Toute la ville » : limite connue du plafond de 5. « Toute la ville » est exclusive : pour préciser des codes, on la retire.
- **Aucune table dans le bundle client** : les suggestions viennent de `GET /api/communes?q=…` (publique, comme le parcours ; 8 suggestions au plus, saisie ≤ 40 caractères) et les libellés des codes déjà choisis de `?codes=a,b` (25 au plus), via `lib/communes.ts` côté serveur. Si la route ne répond pas, un code postal complet (5 chiffres) reste utilisable (« Utiliser le code postal … ») ; le serveur le vérifie au lancement (400 « Code postal inconnu »).
- **Maison** : ni étage, ni niveaux de l'immeuble, ni lots. La question « étage » n'est pas posée (et ne compte pas dans « Question X sur N »), les champs niveaux / lots / nombre de niveaux disparaissent de « Dernière étape » et de « Modifier la recherche », le récap de capture masque étage et niveaux, le bandeau ne propose ni « l'étage » ni niveaux / lots, les filtres « Nb niveaux » et « Nb de lots » et les lignes « Étages » / « Logements » des cartes sont retirés, `etageIndicator` renvoie `null`. Le client n'envoie pas ces valeurs et `POST /api/queries` les ignore même envoyées directement. Appartement : inchangé.
- **Libellés** : « quartier » devient « code postal » / « commune » dans le parcours. La carte de résultat affiche « 13004 Marseille 4e » d'après la table (la commune de l'INSEE de la clé BAN pour un code multi-communes), plus « Marseille » en dur. Le sous-titre « Marseille 4e · 3 adresses très probables » est conservé pour les trois grandes villes (« Paris 15e », « Lyon 3e » aussi) et absent ailleurs. Résultats et historique : chips « Maison » / « Appartement » et lieux (« Tout Paris », « 75015 Paris 15e »), calculés côté serveur (`lib/places.ts`). Slogan « Le bien is in the quartier ! » : inchangé (voix de la marque, pas un libellé de formulaire).
- **Reprise, brouillon, édition, historique** : `rv` (m / a / x) et `rz` (codes postaux de toute la France, 5 au plus ou arrondissements d'une même grande ville) dans les critères d'adresse de reprise ; `rt=1` (Marseille, ancien), `rt=paris`, `rt=lyon` ; un brouillon est revalidé à la lecture (type, codes à 5 chiffres, libellés). Les anciennes recherches Marseille (arrondissements cochés, « Tout Marseille ») s'ouvrent, s'éditent et s'affichent comme avant.
- **Capture** : voir « France entière » dans `docs/import-capture.md` (PR C) : le récap remplace « Arrondissement » (1 à 16) par la saisie assistée du lieu (`LieuPicker`) et ajoute « Type de bien » (un type lu saute la question « Maison ou appartement ? ») ; le parseur lit tout code postal, « Paris 20e », « Lyon 3e », « Marseille 4e », le type, « 3e étage sur 4 » et la surface décimale.
- **Pied de page et mentions légales** : source ajoutée « La Poste, Base officielle des codes postaux (Licence Ouverte 2.0) ».

## « Confirmé sur la surface seule » (transparence, sans effet sur le classement)

Cas Clermont-Ferrand : un « Très probable » ne reposait que sur la surface à ±2 % (73,9 m²), alors que le vrai bien était à 5,7 % (écart Carrez / surface habitable) ; 52 DPE avaient les mêmes consommation et GES. **Le scoring, la règle d'unicité et le classement ne changent pas** : `lib/surface-seule.ts` ne fait que lire les scores déjà calculés.

- **Condition** (`confirmedOnSurfaceOnly`) : niveau « Très probable », hors DPE d'immeuble, et la surface est le seul critère discriminant confirmé (ni date du DPE, ni année, ni énergie finale).
- **Sur la carte** : ligne « Confirmé sur la surface seule ». Si N ≥ 1 : « N autres adresses ont les mêmes consommation et GES avec une surface à moins de 8 % », avec le lien « Voir les « Possible » » (ancre `#liste-possibles` sur la première carte « Possible » ; pas de lien s'il n'y en a pas). N (`othersWithSameConsoGesAndNearSurface`) compte les autres adresses (une fois chacune, quel que soit leur nombre de diagnostics), hors DPE d'immeuble entier, dont conso ET GES sont confirmés, dont la surface est à ≤ 8 % de l'annonce (`SURFACE_NEAR_TOLERANCE`) et qu'aucun critère saisi ne contredit (une année différente de l'année exacte du DPE l'écarte), sur toute la recherche (écartées comprises).
- **Sous le titre** : « Pour confirmer, ajoute l'année de construction ou la date du DPE… » (`confirmationAdvice`), si au moins une carte est confirmée sur la surface seule et qu'aucun DPE n'a de date ou d'année confirmée. Année déjà saisie mais non vérifiée : « L'année ne peut pas être vérifiée car ce DPE ne donne qu'une période ; la date du DPE (dans l'annonce ou le PDF) permet de confirmer. » (période seule) ou « Pour confirmer, ajoute la date du DPE… » (autre cas).
- **Info-bulle** sur « surface proche » (attribut `title`, focusable au clavier, texte repris en `sr-only`) : l'annonce donne souvent la surface Carrez, le DPE la surface habitable, parfois plus grande de plusieurs pour cent.
- Tests : `tests/surface-seule.spec.ts` (calcul pur + écran, fixtures synthétiques `q-surface-*` du faux backend : Clermont N = 3, Lyon N = 1, Ambert N = 0, année confirmée = aucune mention).

## Finitions (branche `claude/finitions`, un commit par point)

1. **Lieu saisi sur l'écran de lecture de la capture** : l'étape « Où est le bien ? » n'est plus posée (comme pour le type de bien lu), et la barre de progression ne le compte plus (le compte est figé à la sortie du récap, `preAnsweredStepsRef`).
2. **Bandeau « Tu as indiqué … : applique-… pour affiner »** : accord (« applique-la » pour l'année, « applique-le » pour niveaux ou lots seuls, « applique-les » pour plusieurs). Ni bandeau ni bouton « Affiner » quand les critères saisis qui dépendent de la BDNB sont déjà confirmés ou tranchés par le DPE (`pendingBdnbCriteria`, `lib/enrich-plan.ts` : année tranchée par l'année exacte du DPE ; niveaux et lots tant qu'ils restent « non vérifiés »).
3. **Conseil « surface seule »** : année déjà saisie mais seulement non vérifiée → « L'année ne peut pas être vérifiée car ce DPE ne donne qu'une période… » (période seule) ou « Pour confirmer, ajoute la date du DPE… » (autre cas).
4. **Comptage des « N autres adresses »** : les candidats contredits par un critère saisi n'y comptent plus.
5. **Après « Affiner »** : « Le classement n'a pas changé. » seul quand un critère saisi dépend de la BDNB ; la phrase « aucun de tes critères n'en dépend » n'est gardée que lorsqu'aucun ne dépend de la BDNB.
6. **Bulle de la carte** : année (ou période) du DPE reprise, même règle que la carte de la liste (`lib/annee-affichee.ts`).
7. **Noms de communes** : tirets rétablis à l'affichage (`communeDisplayName`, `lib/communes-text.ts`), appliqués au chargement de la table côté serveur ; JSON et données inchangés, rien d'importé côté client. Limite : les accents de la base La Poste ne sont pas récupérables.
8. **« Voir le bâtiment »** : panne, délai ou limite = « Données du bâtiment indisponibles, réessaie. » ; réponse vide authentique de la BDNB = « Pas de données de bâtiment pour cette adresse. » (état `absent`, sans bouton à réessayer). Classement des réponses de la BDNB (`lib/bdnb.ts`) : réponse vide **ou refus 4xx autre que 408 et 429** (`rejected`, rien d'enregistré ni mis en cache) = « Pas de données de bâtiment pour cette adresse » ; délai, 408, 429, 5xx, coupure réseau = « réessaie ». Vérifié pour 2 boulevard Lavoisier, Clermont-Ferrand : identifiant BAN `63113_2605_00002`, INSEE `63113` (préfixe), la BDNB répond 200 avec un bâtiment.
9. **Capture** : « lu » plutôt que « à vérifier » quand la lettre de classe confirme : **annulé** (revert) après une régression (Paris 20e : GES « 8* » lu 87). Les valeurs « à vérifier » le restent.
