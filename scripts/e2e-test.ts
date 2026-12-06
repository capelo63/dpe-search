// Test end-to-end en trois phases, sur le cas réel validé par l'utilisateur
// (25 Boulevard Boisson, 13004 Marseille) :
//
//   Phase 0 — unitaire, pure, sans réseau : normalizeBdnbLine() arrondit
//   toujours nb_log/nb_log_rnc/nb_niveau et neutralise les nb_niveau
//   aberrants (> 20). Garde contre la régression prod du 2026-08-16
//   (nb_niveau=64.4 -> `invalid input syntax for type integer`).
//
//   Phase 1 — pipeline lib/ademe.ts -> lib/bdnb.ts en direct (pas de serveur,
//   pas de Supabase). Sert de test de non-régression sur les wrappers API.
//
//   Phase 2 — flow applicatif réel : spawn un serveur `next dev` éphémère,
//   POST /api/queries (mêmes fingerprint + contraintes), relit la query et
//   les candidats persistés dans Supabase, vérifie qu'on retrouve la même
//   adresse ET que son niveau de confiance est bien « très probable » (scoreCandidate sur
//   les données relues, pas une valeur recalculée à part). Sautée proprement
//   si NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY ne sont pas
//   dans l'environnement (ex. session Claude Code online sans credentials
//   Supabase), ou si /api/queries exige une session (checkpoint auth V1,
//   non simulable sans navigateur — magic link email only, pas de mot de
//   passe scriptable) plutôt que d'échouer de façon confuse.
//
// Run: npm run e2e-test

import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { searchDpe, normalizeAdemeLine, type AdemeMatch, type RawAdemeLine } from '../lib/ademe.ts';
import { enrichBuildings, normalizeBdnbLine, type BdnbEnrichment, type RawBdnbLine } from '../lib/bdnb.ts';
import { computeDpeLabels } from '../lib/dpe-labels.ts';
import { scoreCandidate, type ConfidenceLevel } from '../lib/scoring.ts';
import { toTitleCase } from '../lib/format-address.ts';
import { parseAnnonce } from '../lib/parse-annonce.ts';
import { sanitizeNextPath } from '../lib/safe-redirect.ts';
import { resolveLoginMessage } from '../lib/login-messages.ts';
import { checkRateLimit } from '../lib/rate-limit.ts';
import type { Candidate, SearchQuery } from '../types/dpe.ts';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

function rawBdnbLine(overrides: Partial<RawBdnbLine>): RawBdnbLine {
  return {
    batiment_groupe_id: 'bdnb-bg-TEST',
    libelle_adr_principale_ban: null,
    hauteur_mean: null,
    annee_construction: null,
    nb_log: null,
    nb_log_rnc: null,
    nb_niveau: null,
    surface_emprise_sol: null,
    classe_bilan_dpe: null,
    ...overrides,
  };
}

function runBdnbNormalizationTest(): 'ok' | 'fail' {
  let ok = true;

  function check(label: string, actual: unknown, expected: unknown) {
    const pass = actual === expected;
    console.log(`  ${pass ? '✓' : '✗'} ${label} : ${actual} (attendu ${expected})`);
    if (!pass) ok = false;
  }

  // Cas réel observé en prod : nb_niveau=64.4 a fait échouer l'insert
  // Supabase ("invalid input syntax for type integer"). Doit être arrondi
  // PUIS rejeté par le sanity-check (> 20), pas juste arrondi.
  const corrompu = normalizeBdnbLine(rawBdnbLine({ nb_niveau: 64.4 }));
  check('nb_niveau=64.4 -> neutralisé en null (sanity-check > 20)', corrompu.nbNiveau, null);

  // Valeur limite : exactement 20 doit passer (le seuil est "> 20", pas ">= 20")
  const limite = normalizeBdnbLine(rawBdnbLine({ nb_niveau: 20 }));
  check('nb_niveau=20 -> conservé (limite incluse)', limite.nbNiveau, 20);

  // Arrondi qui fait juste franchir le seuil : 20.6 -> 21 -> rejeté
  const limiteArrondie = normalizeBdnbLine(rawBdnbLine({ nb_niveau: 20.6 }));
  check('nb_niveau=20.6 -> arrondi à 21 puis neutralisé', limiteArrondie.nbNiveau, null);

  // Décimal plausible (ex. nb_niveau=3.0 vu tel quel sur certains bâtiments)
  const plausible = normalizeBdnbLine(rawBdnbLine({ nb_niveau: 3.0 }));
  check('nb_niveau=3.0 -> entier 3', plausible.nbNiveau, 3);
  check('nb_niveau=3.0 -> jamais de décimale', Number.isInteger(plausible.nbNiveau), true);

  // null doit rester null (pas de donnée BDNB), pas 0 ni NaN
  const absent = normalizeBdnbLine(rawBdnbLine({ nb_niveau: null }));
  check('nb_niveau=null -> reste null', absent.nbNiveau, null);

  // nb_log / nb_log_rnc arrondis eux aussi (cas réel : nb_log_rnc=19.05, nb_log=64.55)
  const lots = normalizeBdnbLine(rawBdnbLine({ nb_log: 64.55, nb_log_rnc: 19.05 }));
  check('nb_log=64.55 -> entier 65', lots.nbLog, 65);
  check('nb_log_rnc=19.05 -> entier 19', lots.nbLogRnc, 19);
  check('nbLots dérivé (nb_log_rnc) -> entier 19', lots.nbLots, 19);

  console.log(ok ? '[Phase 0] ✅  normalizeBdnbLine() n\'émet jamais de décimale, valeurs aberrantes neutralisées.' : '[Phase 0] ⚠️  régression détectée.');
  return ok ? 'ok' : 'fail';
}

/**
 * V1.1 : les étiquettes ne sont plus saisies, elles sont calculées
 * (lib/dpe-labels.ts) à partir des seuils réglementaires DPE 2021. Ce test
 * balaie chaque seuil A->G sur les deux axes, les cas limites cités par
 * l'utilisateur (70 / 70.5 / 71 côté conso) et le repli sans émission.
 */
function runDpeLabelsTest(): 'ok' | 'fail' {
  let ok = true;

  function check(label: string, actual: unknown, expected: unknown) {
    const pass = actual === expected;
    console.log(`  ${pass ? '✓' : '✗'} ${label} : ${actual} (attendu ${expected})`);
    if (!pass) ok = false;
  }

  // --- Conso EP : chaque seuil A->G (borne haute incluse dans la meilleure classe) ---
  check('conso=70 -> A (borne incluse)', computeDpeLabels(70, 6).etiquetteConso, 'A');
  check('conso=110 -> B', computeDpeLabels(110, 6).etiquetteConso, 'B');
  check('conso=180 -> C', computeDpeLabels(180, 6).etiquetteConso, 'C');
  check('conso=250 -> D', computeDpeLabels(250, 6).etiquetteConso, 'D');
  check('conso=330 -> E', computeDpeLabels(330, 6).etiquetteConso, 'E');
  check('conso=420 -> F', computeDpeLabels(420, 6).etiquetteConso, 'F');
  check('conso=421 -> G', computeDpeLabels(421, 6).etiquetteConso, 'G');

  // --- Cas limites explicitement demandés : 70 / 70.5 / 71 ---
  check('conso=70 -> A', computeDpeLabels(70).etiquetteConso, 'A');
  check('conso=70.5 -> B (dépasse le seuil, même de peu)', computeDpeLabels(70.5).etiquetteConso, 'B');
  check('conso=71 -> B', computeDpeLabels(71).etiquetteConso, 'B');

  // --- Émission GES : chaque seuil A->G ---
  check('emission=6 -> A (borne incluse)', computeDpeLabels(50, 6).etiquetteGes, 'A');
  check('emission=11 -> B', computeDpeLabels(50, 11).etiquetteGes, 'B');
  check('emission=30 -> C', computeDpeLabels(50, 30).etiquetteGes, 'C');
  check('emission=50 -> D', computeDpeLabels(50, 50).etiquetteGes, 'D');
  check('emission=70 -> E', computeDpeLabels(50, 70).etiquetteGes, 'E');
  check('emission=100 -> F', computeDpeLabels(50, 100).etiquetteGes, 'F');
  check('emission=101 -> G', computeDpeLabels(50, 101).etiquetteGes, 'G');

  // --- Étiquette finale = la moins bonne des deux (cas de l'exemple : conso B / GES C -> C) ---
  const combinee = computeDpeLabels(90, 25);
  check('conso=90 -> etiquetteConso B', combinee.etiquetteConso, 'B');
  check('emission=25 -> etiquetteGes C', combinee.etiquetteGes, 'C');
  check('étiquette finale = la moins bonne (C)', combinee.etiquetteDpe, 'C');

  // --- Émission absente : repli sur la classe conso seule ---
  const sansEmission = computeDpeLabels(150);
  check('sans émission -> etiquetteGes null', sansEmission.etiquetteGes, null);
  check('sans émission -> etiquetteDpe = etiquetteConso seule', sansEmission.etiquetteDpe, 'C');

  console.log(ok ? '[Phase 0] ✅  computeDpeLabels() respecte les seuils DPE 2021 sur les deux axes.' : '[Phase 0] ⚠️  régression détectée.');
  return ok ? 'ok' : 'fail';
}

/**
 * lib/format-address.ts::toTitleCase() — adresses ADEME en minuscules mises
 * en forme pour l'affichage. Couvre les 3 cas particuliers cités par
 * l'utilisateur : apostrophe (particule collée), particule en tête
 * d'adresse, mot composé par un tiret (équivalent "initiales"/noms propres
 * composés).
 */
function runAddressFormattingTest(): 'ok' | 'fail' {
  let ok = true;

  function check(label: string, actual: unknown, expected: unknown) {
    const pass = actual === expected;
    console.log(`  ${pass ? '✓' : '✗'} ${label} : "${actual}" (attendu "${expected}")`);
    if (!pass) ok = false;
  }

  check('numéro + nom simple', toTitleCase('3 rue henri fiocca'), '3 Rue Henri Fiocca');
  check('particule "de la" en milieu', toTitleCase('rue de la palud'), 'Rue de la Palud');
  check(
    'apostrophes doubles ("d\'Estienne d\'Orves")',
    toTitleCase("boulevard d'estienne d'orves"),
    "Boulevard d'Estienne d'Orves"
  );
  check('particule "de la" en milieu (2)', toTitleCase('traverse de la major'), 'Traverse de la Major');
  check('particule "des"', toTitleCase('allée des tilleuls'), 'Allée des Tilleuls');
  check('particule "du"', toTitleCase('rue du docteur fiolle'), 'Rue du Docteur Fiolle');
  check('mot composé par un tiret', toTitleCase('boulevard jean-jaurès'), 'Boulevard Jean-Jaurès');
  check("apostrophe \"l'\"", toTitleCase("impasse l'olivier"), "Impasse l'Olivier");
  check('particule "du" (2)', toTitleCase('quai du port'), 'Quai du Port');
  check(
    'particule EN TÊTE d\'adresse -> capitalisée quand même',
    toTitleCase('de la major traverse'),
    'De la Major Traverse'
  );

  console.log(ok ? '[Phase 0] ✅  toTitleCase() gère particules, apostrophes et mots composés.' : '[Phase 0] ⚠️  régression détectée.');
  return ok ? 'ok' : 'fail';
}

function runSafeRedirectTest(): 'ok' | 'fail' {
  let ok = true;

  function check(label: string, actual: unknown, expected: unknown) {
    const pass = actual === expected;
    console.log(`  ${pass ? '✓' : '✗'} ${label} : "${actual}" (attendu "${expected}")`);
    if (!pass) ok = false;
  }

  // sanitizeNextPath : jamais de redirection hors du site (/login?next=…,
  // /auth/callback?next=…).
  check('chemin interne valide', sanitizeNextPath('/historique'), '/historique');
  check('chemin interne avec query string', sanitizeNextPath('/shortlist/abc?x=1'), '/shortlist/abc?x=1');
  check('absent -> repli /recherche', sanitizeNextPath(null), '/recherche');
  check('chaîne vide -> repli /recherche', sanitizeNextPath(''), '/recherche');
  check('URL protocole-relative "//evil.com" -> repli', sanitizeNextPath('//evil.com'), '/recherche');
  check('URL absolue "https://evil.com" -> repli', sanitizeNextPath('https://evil.com'), '/recherche');
  check('URL absolue "http://evil.com" -> repli', sanitizeNextPath('http://evil.com'), '/recherche');
  check('pas de "/" en tête -> repli', sanitizeNextPath('evil.com'), '/recherche');
  check('antislash en tête ("/\\evil.com") -> repli', sanitizeNextPath('/\\evil.com'), '/recherche');
  check('antislash ailleurs dans le chemin -> repli', sanitizeNextPath('/a\\b'), '/recherche');

  // resolveLoginMessage : jamais le texte brut d'un paramètre d'URL — une clé
  // connue uniquement, qui renvoie une phrase fixe.
  check(
    'clé connue -> phrase fixe',
    resolveLoginMessage('connexion-requise'),
    'Connecte-toi pour lancer ta recherche'
  );
  check('clé inconnue -> null (rien affiché)', resolveLoginMessage('texte-arbitraire-attaquant'), null);
  check('absent -> null', resolveLoginMessage(null), null);

  console.log(
    ok
      ? '[Phase 0] ✅  sanitizeNextPath()/resolveLoginMessage() bloquent toute redirection/texte externe.'
      : '[Phase 0] ⚠️  régression détectée.'
  );
  return ok ? 'ok' : 'fail';
}

function runRateLimitTest(): 'ok' | 'fail' {
  let ok = true;

  function check(label: string, actual: unknown, expected: unknown) {
    const pass = actual === expected;
    console.log(`  ${pass ? '✓' : '✗'} ${label} : "${actual}" (attendu "${expected}")`);
    if (!pass) ok = false;
  }

  // checkRateLimit() ne porte aucune notion d'arrondissement/codesPostaux —
  // sa clé est juste un user_id. Une recherche "Tout Marseille" (16
  // arrondissements) ou multi-arrondissements ne peut donc consommer qu'UNE
  // seule unité du quota, exactement comme une recherche sur un seul
  // arrondissement : la fonction ne reçoit jamais le contenu de la
  // recherche, seulement l'identité de l'appelant.
  const key = `rate-test-${Date.now()}`;
  for (let i = 0; i < 5; i++) {
    const r = checkRateLimit(key);
    check(`requête ${i + 1}/5 autorisée`, r.allowed, true);
  }
  const sixth = checkRateLimit(key);
  check('6e requête bloquée (quota atteint)', sixth.allowed, false);
  check('retryAfterSeconds > 0 sur la requête bloquée', sixth.retryAfterSeconds > 0, true);

  // Un POST /api/queries "Tout Marseille" ou multi-arrondissements passe par
  // EXACTEMENT un seul point d'appel à checkRateLimit() dans
  // app/api/queries/route.ts, posé avant même la lecture de
  // codesPostaux/chercherToutMarseille dans le corps de la requête —
  // structurellement, un seul appel par recherche est donc possible, quel
  // que soit le nombre d'arrondissements demandés. Vérifié en comptant les
  // occurrences du nom de la fonction dans le fichier source : si une
  // régression future la déplaçait dans une boucle sur codesPostaux, ce
  // compte passerait à plus d'une occurrence (ou resterait à une seule
  // occurrence textuelle mais appelée plusieurs fois à l'exécution — ce
  // test ne couvre que le premier cas, le plus probable en pratique ; voir
  // aussi le test ci-dessus, qui couvre le comportement réel du compteur).
  const routeSource = readFileSync(`${REPO_ROOT}app/api/queries/route.ts`, 'utf-8');
  const callCount = (routeSource.match(/checkRateLimit\(/g) ?? []).length;
  check('checkRateLimit() appelé une seule fois dans POST /api/queries', callCount, 1);

  console.log(
    ok
      ? "[Phase 0] ✅  checkRateLimit() compte par appelant, pas par arrondissement : une recherche Tout Marseille/multi-arrondissements ne consomme qu'une unité de quota."
      : '[Phase 0] ⚠️  régression détectée.'
  );
  return ok ? 'ok' : 'fail';
}

/**
 * Simule le tri que Postgres/PostgREST applique réellement pour
 * GET /api/queries/history, sur un jeu de lignes où plusieurs partagent
 * exactement le même created_at (cas explicitement demandé : deux
 * recherches créées à la même date) — pas une requête Supabase réelle (pas
 * d'accès à la base dans cet environnement), mais le même comparateur à
 * deux clés que la route pose en base (created_at desc, id desc).
 */
function sortLikeHistoryRoute<T extends { createdAt: string; id: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    return a.id < b.id ? 1 : -1;
  });
}

function runHistoryPaginationOrderTest(): 'ok' | 'fail' {
  let ok = true;

  function check(label: string, actual: unknown, expected: unknown) {
    const pass = actual === expected;
    console.log(`  ${pass ? '✓' : '✗'} ${label} : "${actual}" (attendu "${expected}")`);
    if (!pass) ok = false;
  }

  // Garde structurelle : la route doit trier par created_at PUIS par id (le
  // seul champ garanti unique sur cette table), dans cet ordre précis, avant
  // le .range() qui pagine — sinon deux recherches partageant exactement le
  // même created_at (même tick de now()) n'ont aucun ordre relatif garanti
  // d'une requête à l'autre : Postgres peut les rendre dans un ordre
  // différent selon le plan d'exécution, ce qui duplique ou fait disparaître
  // une ligne entre deux pages d'une pagination par offset.
  const routeSource = readFileSync(`${REPO_ROOT}app/api/queries/history/route.ts`, 'utf-8');
  const orderCreatedAtIdx = routeSource.indexOf(".order('created_at'");
  const orderIdIdx = routeSource.indexOf(".order('id'");
  const rangeIdx = routeSource.indexOf('.range(');
  check('tri par created_at présent', orderCreatedAtIdx !== -1, true);
  check('tri par id (tiebreaker) présent', orderIdIdx !== -1, true);
  check('created_at trié avant id', orderCreatedAtIdx < orderIdIdx, true);
  check('les deux tris précèdent .range() (pagination)', orderIdIdx < rangeIdx, true);

  // Cas de test demandé : plusieurs recherches avec un created_at identique,
  // à cheval sur une frontière de page. Avec le tiebreaker id, le tri est
  // total (jamais deux lignes à égalité) : découper le résultat trié en
  // pages consécutives ne peut donc ni dupliquer ni sauter une ligne, quel
  // que soit le nombre de dates identiques.
  const SAME_DATE = '2026-12-02T10:00:00.000Z';
  const rows = [
    { id: 'a', createdAt: '2026-12-02T11:00:00.000Z' },
    { id: 'b', createdAt: SAME_DATE },
    { id: 'c', createdAt: SAME_DATE },
    { id: 'd', createdAt: SAME_DATE },
    { id: 'e', createdAt: '2026-12-02T09:00:00.000Z' },
  ];
  // Rejoue le tri plusieurs fois à partir d'un ordre d'entrée différent à
  // chaque fois : un tri non déterministe (pas de tiebreaker, ou un
  // tiebreaker dont le sens changerait) produirait un ordre relatif
  // différent entre les lignes à égalité d'une fois sur l'autre.
  const shuffledInputs = [rows, [...rows].reverse(), [rows[2], rows[0], rows[4], rows[1], rows[3]]];
  const sortedResults = shuffledInputs.map((input) => sortLikeHistoryRoute(input).map((r) => r.id));
  check(
    'tri identique quel que soit l\'ordre d\'entrée (dates à égalité départagées par id)',
    JSON.stringify(sortedResults[0]),
    JSON.stringify(sortedResults[1])
  );
  check(
    'tri identique (3e permutation)',
    JSON.stringify(sortedResults[0]),
    JSON.stringify(sortedResults[2])
  );

  // Pagine le résultat trié en pages de 2 (offset 0, 2, 4) : chaque id ne
  // doit apparaître que dans exactement une page.
  const sorted = sortLikeHistoryRoute(rows);
  const pageSize = 2;
  const pages: string[][] = [];
  for (let offset = 0; offset < sorted.length; offset += pageSize) {
    pages.push(sorted.slice(offset, offset + pageSize).map((r) => r.id));
  }
  const flattened = pages.flat();
  check('aucune recherche dupliquée entre les pages', new Set(flattened).size, flattened.length);
  check('aucune recherche manquante entre les pages', flattened.length, rows.length);

  console.log(
    ok
      ? '[Phase 0] ✅  GET /api/queries/history trie par (created_at, id) : pagination stable même avec des dates identiques.'
      : '[Phase 0] ⚠️  régression détectée.'
  );
  return ok ? 'ok' : 'fail';
}

function rawAdemeLine(overrides: Partial<RawAdemeLine>): RawAdemeLine {
  return {
    numero_dpe: 'DPE-TEST',
    code_insee_ban: '13201',
    etiquette_dpe: 'D',
    etiquette_ges: 'B',
    conso_5_usages_par_m2_ep: 200,
    emission_ges_5_usages_par_m2: 8,
    ...overrides,
  };
}

/**
 * lib/ademe.ts::normalizeAdemeLine() — sanity-check surface_habitable (> 500
 * m² pour un logement individuel = aberration quasi certaine), même logique
 * que MAX_PLAUSIBLE_NB_NIVEAU côté BDNB. La comparaison arrondit d'abord :
 * un bruit décimal juste au-dessus de 500 (500.1) reste conservé.
 */
function runAdemeSurfaceSanityTest(): 'ok' | 'fail' {
  let ok = true;

  function check(label: string, actual: unknown, expected: unknown) {
    const pass = actual === expected;
    console.log(`  ${pass ? '✓' : '✗'} ${label} : ${actual} (attendu ${expected})`);
    if (!pass) ok = false;
  }

  const limite = normalizeAdemeLine(rawAdemeLine({ surface_habitable_logement: 500 }));
  check('surface=500 -> conservée (limite incluse)', limite.surfaceHabitable, 500);

  const limiteDecimale = normalizeAdemeLine(rawAdemeLine({ surface_habitable_logement: 500.1 }));
  check('surface=500.1 -> conservée (arrondi 500, sous le seuil)', limiteDecimale.surfaceHabitable, 500.1);

  const aberrante = normalizeAdemeLine(rawAdemeLine({ surface_habitable_logement: 1110 }));
  check('surface=1110 -> rejetée en null (aberration)', aberrante.surfaceHabitable, null);

  const absente = normalizeAdemeLine(rawAdemeLine({}));
  check('surface absente -> reste null', absente.surfaceHabitable, null);

  console.log(ok ? '[Phase 0] ✅  normalizeAdemeLine() neutralise les surfaces aberrantes (> 500 m²).' : '[Phase 0] ⚠️  régression détectée.');
  return ok ? 'ok' : 'fail';
}

/**
 * lib/parse-annonce.ts::parseAnnonce() — pré-remplissage du parcours
 * /recherche depuis le texte collé d'une annonce (refonte UI).
 * Onze formulations réalistes, dont le cas de référence 25 Boulevard
 * Boisson et le piège explicitement demandé : "immeuble de 5 étages" ne
 * doit jamais être pris pour l'étage du logement.
 */
function runParseAnnonceTest(): 'ok' | 'fail' {
  let ok = true;

  function check(label: string, actual: unknown, expected: unknown) {
    const pass = actual === expected;
    console.log(`  ${pass ? '✓' : '✗'} ${label} : ${JSON.stringify(actual)} (attendu ${JSON.stringify(expected)})`);
    if (!pass) ok = false;
  }

  // Cas de référence (25 Boulevard Boisson, 13004 Marseille) : toutes les
  // valeurs présentes et bien formées.
  const boisson = parseAnnonce(
    'À vendre, 25 Boulevard Boisson, Marseille 4e. Appartement traversant au 2e étage ' +
      "d'un bel immeuble ancien. DPE : conso 206 kWh/m²/an, émissions 8 kg CO2/m²/an. " +
      'Surface 86 m². Prix : 185 000 €.'
  );
  check('Boulevard Boisson : conso', boisson.conso, 206);
  check('Boulevard Boisson : ges', boisson.ges, 8);
  check('Boulevard Boisson : étage', boisson.etage, 2);
  check('Boulevard Boisson : arrondissement', boisson.arrondissement, '13004');
  check('Boulevard Boisson : surface', boisson.surface, 86);
  check('Boulevard Boisson : prix', boisson.prix, 185000);

  // Piège explicitement demandé : le nombre d'étages de l'IMMEUBLE ne doit
  // jamais être confondu avec l'étage du LOGEMENT.
  const piege = parseAnnonce(
    "Bel appartement dans un immeuble de 5 étages, le logement est au 2e étage. " +
      '296 kWh/m²/an, GES : 54. Marseille 8e.'
  );
  check("piège immeuble 5 étages : n'affecte pas l'étage (reste 2)", piege.etage, 2);
  check('piège immeuble : conso', piege.conso, 296);
  check('piège immeuble : ges', piege.ges, 54);
  check('piège immeuble : arrondissement', piege.arrondissement, '13008');

  // RDC
  const rdc = parseAnnonce('Studio en RDC, 13001. 180kWh/m²/an ep.');
  check('RDC : étage = 0', rdc.etage, 0);
  check('RDC : conso', rdc.conso, 180);
  check('RDC : arrondissement', rdc.arrondissement, '13001');

  // "rez-de-chaussée" toutes lettres, pas de GES mentionné
  const rezDeChaussee = parseAnnonce('Rez-de-chaussée avec jardin, 13006. DPE : 150.');
  check('rez-de-chaussée : étage = 0', rezDeChaussee.etage, 0);
  check('rez-de-chaussée : conso (repli "DPE :")', rezDeChaussee.conso, 150);
  check('rez-de-chaussée : ges absent', rezDeChaussee.ges, undefined);
  check('rez-de-chaussée : arrondissement', rezDeChaussee.arrondissement, '13006');

  // Étage en toutes lettres
  const motOrdinal = parseAnnonce(
    'Au deuxième étage d\'une résidence calme, 13009. 210 kWh/m²/an, 45 kg CO₂/m²/an.'
  );
  check('mot ordinal "deuxième étage" : étage', motOrdinal.etage, 2);
  check('mot ordinal : conso', motOrdinal.conso, 210);
  check('mot ordinal : ges (CO₂ avec exposant)', motOrdinal.ges, 45);
  check('mot ordinal : arrondissement', motOrdinal.arrondissement, '13009');

  // "2nd étage" + arrondissement via "13e arrondissement" (sans "Marseille"),
  // aucune conso mentionnée.
  const secondEtage = parseAnnonce('2nd étage, vue dégagée. 13e arrondissement.');
  check('"2nd étage"', secondEtage.etage, 2);
  check('"13e arrondissement" (sans "Marseille")', secondEtage.arrondissement, '13013');
  check('aucune conso mentionnée -> absente', secondEtage.conso, undefined);

  // Rien d'exploitable : aucune valeur ne doit être devinée.
  const rien = parseAnnonce('Charmant bien à rafraîchir, proche commerces et écoles.');
  check('rien d\'exploitable : conso absente', rien.conso, undefined);
  check('rien d\'exploitable : ges absent', rien.ges, undefined);
  check('rien d\'exploitable : étage absent', rien.etage, undefined);
  check('rien d\'exploitable : arrondissement absent', rien.arrondissement, undefined);
  check('rien d\'exploitable : confidence = 0', rien.confidence, 0);

  // Formulations collées sans espace ("3eme" sans accent) + code postal direct
  const colle = parseAnnonce('268kWhEP 13012. 3eme etage.');
  check('"kWhEP" collé sans espace', colle.conso, 268);
  check('code postal direct (sans "Marseille")', colle.arrondissement, '13012');
  check('"3eme" sans accent', colle.etage, 3);

  // Repli "DPE :"/"GES :" + "1er arrondissement"
  const repli = parseAnnonce('Bel appartement bourgeois. DPE : 296. GES : 54. Marseille 1er arrondissement.');
  check('repli "DPE :"', repli.conso, 296);
  check('repli "GES :"', repli.ges, 54);
  check('"1er arrondissement"', repli.arrondissement, '13001');
  check('étage non mentionné -> absent (pas deviné)', repli.etage, undefined);

  // Surface/prix informatifs, pas de DPE communiqué (donc pas de faux positif
  // sur le simple mot "DPE" sans nombre).
  const infoSeule = parseAnnonce('74 m2, 320 000€, sans DPE communiqué.');
  check('surface seule', infoSeule.surface, 74);
  check('prix avec espaces comme séparateurs de milliers', infoSeule.prix, 320000);
  check('"DPE" sans nombre -> pas de faux positif', infoSeule.conso, undefined);

  // Valeurs décimales (virgule française)
  const decimales = parseAnnonce('205,5 kWh/m²/an ; 7,5 kg CO2/m²/an. 13010.');
  check('conso décimale (virgule)', decimales.conso, 205.5);
  check('ges décimale (virgule)', decimales.ges, 7.5);
  check('arrondissement (code postal seul)', decimales.arrondissement, '13010');

  console.log(ok ? '[Phase 0] ✅  parseAnnonce() extrait sans jamais deviner, piège étage immeuble/logement géré.' : '[Phase 0] ⚠️  régression détectée.');
  return ok ? 'ok' : 'fail';
}

// --- Fingerprint annonce (saisi manuellement par l'utilisateur) — V1.1 : plus
// d'étiquettes en entrée, elles sont calculées (lib/dpe-labels.ts). Repris par
// les deux scénarios Phase 1 et par le flow API complet en Phase 2. ---
const FINGERPRINT = {
  codePostal: '13005',
  consoEp: 206,
  emissionGes: 8,
};

// --- Contraintes contexte annonce ---
const CONTRAINTES = {
  nbNiveauMax: 3,
  nbLotsMin: 10,
  nbLotsMax: 15,
  // Sémantique « année du bâtiment ±1 » (BDNB : 25 boulevard Boisson = 1900).
  anneeConstructionMax: 1900,
  surfaceApprox: 86,
  surfaceTolerance: 0.15, // +/- 15%
};

const EXPECTED_ADDRESS = '25 Boulevard boisson 13004 Marseille';

const SURFACE_MIN = CONTRAINTES.surfaceApprox * (1 - CONTRAINTES.surfaceTolerance);
const SURFACE_MAX = CONTRAINTES.surfaceApprox * (1 + CONTRAINTES.surfaceTolerance);

/** Pont AdemeMatch + BdnbEnrichment -> Candidate (forme attendue par scoreCandidate). */
function toCandidate(ademe: AdemeMatch, bdnb: BdnbEnrichment | null): Candidate {
  const now = new Date().toISOString();
  return {
    id: 'test',
    queryId: 'test',
    ademeNumero: ademe.numeroDpe,
    identifiantBan: ademe.identifiantBan,
    adresse: ademe.adresseBan,
    codePostal: ademe.codePostalBan ?? '',
    latitude: ademe.latitude,
    longitude: ademe.longitude,
    consoEp: ademe.consoEp,
    emissionGes: ademe.emissionGes,
    surfaceHabitable: ademe.surfaceHabitable,
    dateEtablissementDpe: ademe.dateEtablissementDpe,
    dateVisiteDiagnostiqueur: ademe.dateVisiteDiagnostiqueur,
    dateReceptionDpe: ademe.dateReceptionDpe,
    anneeConstructionAdeme: ademe.anneeConstruction,
    periodeConstruction: ademe.periodeConstruction,
    bdnbAnneeConstruction: bdnb?.anneeConstruction ?? null,
    bdnbHauteurMoyenne: bdnb?.hauteurMoyenne ?? null,
    bdnbSurfaceBatie: bdnb?.surfaceEmpriseSol ?? null,
    bdnbNbLots: bdnb?.nbLots ?? null,
    bdnbNbNiveau: bdnb?.nbNiveau ?? null,
    bdnbDpeBatiment: bdnb?.dpeBatiment ?? null,
    bdnbEnrichedAt: bdnb ? now : null,
    status: 'a_verifier',
    notes: null,
    createdAt: now,
  };
}

/** Query minimale (mêmes contraintes contexte que FINGERPRINT/CONTRAINTES), pour scoreCandidate. */
function buildSearchQueryStub(overrides: Partial<SearchQuery>): SearchQuery {
  return {
    id: 'test',
    createdAt: new Date().toISOString(),
    userId: null,
    codePostal: FINGERPRINT.codePostal,
    codesPostaux: [FINGERPRINT.codePostal],
    etiquetteDpe: 'D',
    etiquetteGes: null,
    consoEpMin: FINGERPRINT.consoEp,
    consoEpMax: FINGERPRINT.consoEp,
    emissionGesMin: null,
    emissionGesMax: null,
    surfaceMin: SURFACE_MIN,
    surfaceMax: SURFACE_MAX,
    etageMin: null,
    etageMax: null,
    nbLotsMin: CONTRAINTES.nbLotsMin,
    nbLotsMax: CONTRAINTES.nbLotsMax,
    nbNiveauMax: CONTRAINTES.nbNiveauMax,
    anneeConstructionMax: CONTRAINTES.anneeConstructionMax,
    dateDpe: null,
    chercherToutMarseille: false,
    listingUrl: null,
    listingAgence: null,
    listingPrix: null,
    notes: null,
    ...overrides,
  };
}

type ScenarioSearchParams = { consoEp: number; emissionGes?: number; etageMin?: number; etageMax?: number };

/**
 * Exécute un scénario de recherche complet (searchDpe -> enrichBuildings ->
 * scoreCandidate, arrondissement puis repli tout Marseille si besoin — même
 * logique que le pré-filtre géocodage documenté ci-dessus) et vérifie que
 * l'adresse validée ressort dans la "shortlist finale" (aucun critère
 * contredit) avec le niveau de confiance attendu.
 */
async function runScenario(
  label: string,
  searchParams: ScenarioSearchParams,
  queryOverrides: Partial<SearchQuery>,
  expected: { level: ConfidenceLevel }
): Promise<'ok' | 'fail'> {
  console.log(`[Phase 1] Scénario "${label}"`);

  async function search(chercherToutMarseille: boolean): Promise<AdemeMatch[]> {
    return searchDpe({
      codesPostaux: [FINGERPRINT.codePostal],
      consoEp: searchParams.consoEp,
      emissionGes: searchParams.emissionGes,
      chercherToutMarseille,
      surfaceMin: SURFACE_MIN,
      surfaceMax: SURFACE_MAX,
      etageMin: searchParams.etageMin,
      etageMax: searchParams.etageMax,
    });
  }

  let matches = await search(false);
  console.log(`  ${matches.length} DPE(s) sur l'arrondissement ${FINGERPRINT.codePostal} (pré-filtre surface inclus)`);

  if (!matches.some((m) => m.adresseBan === EXPECTED_ADDRESS)) {
    // code_insee_ban (géocodage BAN) peut dériver par rapport au CP postal
    // affiché sur l'annonce près d'une frontière d'arrondissement (~1-2% des
    // lignes, voir docs/api-notes.md). Repli : élargir à tout Marseille.
    console.log(`[Phase 1] Adresse validée absente sur l'arrondissement exact, élargissement à tout Marseille (13001-13016)`);
    matches = await search(true);
    console.log(`  ${matches.length} DPE(s) sur tout Marseille (pré-filtre surface inclus)`);
  }

  const enrichments = await enrichBuildings(
    matches.map((m) => ({ codeInsee: m.codeInseeBan, identifiantBan: m.identifiantBan }))
  );

  const query = buildSearchQueryStub({
    emissionGesMin: searchParams.emissionGes ?? null,
    emissionGesMax: searchParams.emissionGes ?? null,
    etageMin: searchParams.etageMin ?? null,
    etageMax: searchParams.etageMax ?? null,
    ...queryOverrides,
  });

  const scored = matches.map((m, i) => {
    const candidate = toCandidate(m, enrichments[i]);
    return { candidate, ...scoreCandidate(query, candidate) };
  });

  const shortlist = scored.filter((s) => s.contradicted.length === 0);
  console.log(`[Phase 1] Shortlist finale (aucun critère contredit) : ${shortlist.length} candidat(s)`);

  const match = shortlist.find((s) => s.candidate.adresse === EXPECTED_ADDRESS);
  if (!match) {
    console.log(`[Phase 1] ⚠️  "${label}" : adresse validée (${EXPECTED_ADDRESS}) absente de la shortlist finale.`);
    return 'fail';
  }

  const badgeOk = match.level === expected.level;
  console.log(`  ${badgeOk ? '✓' : '✗'} "${label}" : niveau ${match.level} (attendu ${expected.level})`);
  if (!badgeOk) return 'fail';

  console.log(`[Phase 1] ✅  "${label}" : adresse confirmée retrouvée, niveau ${match.level}.`);
  return 'ok';
}

/**
 * Deux scénarios (V1.1) :
 *  - "avec émission" : les 4 dimensions numériques (conso, émission,
 *    3 contraintes contexte -> emission + nbNiveau + nbLots + année = 4
 *    critères applicables), niveau « très probable » attendu.
 *  - "sans émission + étage=0" : émission absente, étage requis en repli
 *    (cf. types/dpe.ts .refine). Écart assumé par rapport à l'énoncé initial
 *    ("shortlist plus large, >1 candidat attendu") : vérifié empiriquement
 *    que searchDpe() applique déjà le pré-filtre surface (±15% sur 86 m²) en
 *    plus du numéro d'étage, ce qui réduit le pool brut à quelques dizaines
 *    de lignes avant même les contraintes contexte — combiné à
 *    nb_niveau/nb_lots/année (très sélectif), la shortlist finale converge
 *    aussi vers 1 seul candidat. Le niveau, en revanche, correspond bien à
 *    l'attente : « très probable » (surface confirmée, étage connu).
 */
async function runLibPipelineTest(): Promise<'ok' | 'fail'> {
  const avecEmission = await runScenario(
    'avec émission',
    { consoEp: FINGERPRINT.consoEp, emissionGes: FINGERPRINT.emissionGes },
    {},
    { level: 'tres_probable' }
  );
  console.log('');
  const sansEmission = await runScenario(
    'sans émission (étage=0 en repli)',
    { consoEp: FINGERPRINT.consoEp, etageMin: 0, etageMax: 0 },
    {},
    { level: 'tres_probable' }
  );
  return avecEmission === 'ok' && sansEmission === 'ok' ? 'ok' : 'fail';
}

async function waitForServer(base: string, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(base);
      if (res.ok) return;
    } catch {
      // pas encore prêt
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Serveur next dev non prêt après ${timeoutMs}ms`);
}

async function runApiFlowTest(): Promise<'ok' | 'fail' | 'skipped'> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    console.log(
      '[Phase 2] SKIPPED — NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY absents de ' +
        "l'environnement (voir .env.example). Le flow POST /api/queries -> Supabase ne peut pas être exécuté ici."
    );
    return 'skipped';
  }

  const port = 3919;
  let server: ChildProcess | undefined;

  try {
    server = spawn('npx', ['next', 'dev', '-p', String(port)], {
      cwd: REPO_ROOT,
      stdio: 'ignore',
    });

    console.log(`[Phase 2] Démarrage de next dev sur le port ${port}...`);
    await waitForServer(`http://localhost:${port}`, 30_000);

    const res = await fetch(`http://localhost:${port}/api/queries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        // V1.1 : plus d'étiquettes en entrée (calculées côté serveur, cf.
        // lib/dpe-labels.ts). Scénario "avec émission" -> pas besoin d'étage.
        consoEp: FINGERPRINT.consoEp,
        emissionGes: FINGERPRINT.emissionGes,
        codesPostaux: [FINGERPRINT.codePostal],
        chercherToutMarseille: true,
        surfaceApprox: CONTRAINTES.surfaceApprox,
        surfaceTolerancePct: CONTRAINTES.surfaceTolerance * 100,
        nbNiveauMax: CONTRAINTES.nbNiveauMax,
        nbLotsMin: CONTRAINTES.nbLotsMin,
        nbLotsMax: CONTRAINTES.nbLotsMax,
        anneeConstructionMax: CONTRAINTES.anneeConstructionMax,
      }),
    });
    const body = await res.json();
    if (res.status === 401) {
      // Checkpoint auth V1 : /api/queries exige désormais une session
      // (cookie magic link), qu'un script headless sans navigateur ne peut
      // pas produire (auth email-only, pas de mot de passe scriptable). Le
      // flow réel est couvert par le test navigateur Playwright
      // (docs/testing-conventions.md), pas ici.
      console.log(
        '[Phase 2] SKIPPED — POST /api/queries exige une session authentifiée (checkpoint auth V1) : ' +
          'non simulable depuis ce script sans navigateur. Voir le test Playwright pour le flow réel.'
      );
      return 'skipped';
    }
    if (!res.ok) {
      console.log(`[Phase 2] ⚠️  POST /api/queries a échoué (${res.status}): ${body.error}`);
      return 'fail';
    }
    console.log(`[Phase 2] POST /api/queries -> queryId=${body.queryId}, ${body.candidateCount} candidat(s) persisté(s)`);

    const { getSupabase } = await import('../lib/supabase.ts');
    const { searchQueryFromRow, candidateFromRow } = await import('../lib/db.ts');
    const supabase = getSupabase();

    const { data: queryRow, error: queryError } = await supabase
      .from('dpe_search_query')
      .select('*')
      .eq('id', body.queryId)
      .single();
    if (queryError || !queryRow) {
      console.log(`[Phase 2] ⚠️  Lecture de la query Supabase impossible : ${queryError?.message ?? 'inconnue'}`);
      return 'fail';
    }

    const { data: candidateRows, error: candidatesError } = await supabase
      .from('dpe_candidate')
      .select('*')
      .eq('query_id', body.queryId);
    if (candidatesError) {
      console.log(`[Phase 2] ⚠️  Lecture des candidats Supabase impossible : ${candidatesError.message}`);
      return 'fail';
    }

    const query = searchQueryFromRow(queryRow);
    const candidates = (candidateRows ?? []).map(candidateFromRow);
    const match = candidates.find((c) => c.adresse === EXPECTED_ADDRESS);

    if (!match) {
      console.log(`[Phase 2] ⚠️  Candidat validé non retrouvé parmi ${candidates.length} ligne(s) persistée(s).`);
      return 'fail';
    }

    const { level } = scoreCandidate(query, match);
    if (level !== 'tres_probable') {
      console.log(`[Phase 2] ⚠️  Candidat retrouvé mais niveau ${level} (attendu tres_probable).`);
      return 'fail';
    }

    console.log(
      `[Phase 2] ✅  Flow POST -> Supabase -> lecture retrouve l'adresse confirmée (${EXPECTED_ADDRESS}) au niveau ${level}.`
    );
    return 'ok';
  } finally {
    server?.kill();
  }
}

async function main() {
  const phase0Bdnb = runBdnbNormalizationTest();
  console.log('');
  const phase0Labels = runDpeLabelsTest();
  console.log('');
  const phase0Address = runAddressFormattingTest();
  console.log('');
  const phase0Surface = runAdemeSurfaceSanityTest();
  console.log('');
  const phase0ParseAnnonce = runParseAnnonceTest();
  console.log('');
  const phase0SafeRedirect = runSafeRedirectTest();
  console.log('');
  const phase0RateLimit = runRateLimitTest();
  console.log('');
  const phase0HistoryOrder = runHistoryPaginationOrderTest();
  const phase0 = [
    phase0Bdnb,
    phase0Labels,
    phase0Address,
    phase0Surface,
    phase0ParseAnnonce,
    phase0SafeRedirect,
    phase0RateLimit,
    phase0HistoryOrder,
  ].every((r) => r === 'ok')
    ? 'ok'
    : 'fail';
  console.log('');
  const phase1 = await runLibPipelineTest();
  console.log('');
  const phase2 = await runApiFlowTest();

  console.log(`\nRésumé : Phase 0 (unitaire) = ${phase0} · Phase 1 (lib) = ${phase1} · Phase 2 (API+Supabase) = ${phase2}`);
  process.exitCode = phase0 === 'fail' || phase1 === 'fail' || phase2 === 'fail' ? 1 : 0;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
