import type { Candidate, SearchQuery } from '@/types/dpe';
import { inReadingWindow } from './reading-window';
import { estDansFenetreRecalcul } from './energie-primaire';
import { COPY, etageLabel } from './copy';

/**
 * Confiance par critères vérifiés (fiabilité du moteur). Un critère n'est
 * plus « réussi par défaut » quand la donnée manque :
 *  - confirmed    : la donnée existe et correspond ;
 *  - contradicted : la donnée existe et ne correspond pas ;
 *  - unverified   : la donnée manque (ou n'est qu'approchante) — le critère
 *                   sort du score, il ne confirme ni ne contredit.
 */
export type CriterionStatus = 'confirmed' | 'contradicted' | 'unverified';

export type CriterionKey = 'conso' | 'ges' | 'surface' | 'date' | 'annee' | 'niveaux' | 'niveauxTotal' | 'lots' | 'energie' | 'etage';

export type Criterion = {
  key: CriterionKey;
  label: string;
  status: CriterionStatus;
  /** Critère « discriminant » : peut à lui seul porter un candidat à « Très probable ». */
  discriminating: boolean;
  /**
   * « Proche » : la donnée existe et s'écarte un peu de la valeur saisie (surface à 2-8 %). Le critère reste
   * `unverified` : il ne confirme ni ne contredit, donc ne peut jamais porter un candidat à « Très probable ».
   */
  near?: boolean;
};

export type ConfidenceLevel = 'tres_probable' | 'possible' | 'peu_probable';

/**
 * Niveau le plus haut qu'un candidat retrouvé par une consommation RECALCULÉE (lib/energie-primaire.ts) peut atteindre.
 * « possible » (prudent : la valeur affichée n'est pas celle de la base) ; « tres_probable » lèverait le plafond.
 */
export const NIVEAU_MAX_CONSO_RECALCULEE: ConfidenceLevel = 'possible';

/**
 * Étage, affiché sur la carte. L'étage ne contredit JAMAIS (le DPE le laisse à 0 par défaut ou le numérote
 * autrement) : il ne change ni le niveau de confiance ni la règle d'unicité.
 *  - confirmed / unverified : l'étage devient un critère (`key: 'etage'`, jamais discriminant, sans poids dans
 *    evidenceWeight) ; seul un étage confirmé départage, à confiance égale (cf. compareRelevance) ;
 *  - non_comparable / absent / not_entered : simple ligne d'information, hors critères.
 */
export type EtageIndicator = {
  status: 'confirmed' | 'unverified' | 'non_comparable' | 'absent' | 'not_entered';
  label: string;
};

export type CandidateScore = {
  /** Seulement les critères saisis sur la recherche (les autres n'existent pas). */
  criteria: Criterion[];
  confirmed: Criterion[];
  contradicted: Criterion[];
  unverified: Criterion[];
  level: ConfidenceLevel;
  /** Étage (cf. EtageIndicator) ; `null` pour une maison (pas d'étage). Ne contredit jamais ; sans effet sur le niveau. */
  etage: EtageIndicator | null;
  /** Écart relatif de surface par rapport à la surface saisie (0 = identique), `null` si inconnu. */
  surfaceGap: number | null;
  /** DPE de l'immeuble entier : classé après les logements, hors règle d'unicité (cf. lib/group.ts). */
  immeuble: boolean;
  /** La consommation saisie ne correspond qu'après recalcul avec un autre coefficient de l'électricité. */
  consoRecalculee: boolean;
  /** Date ISO la plus récente du DPE (établissement, visite, réception) ; sert au départage final (cf. compareTieBreak). */
  dpeDate: string | null;
  /** Numéro ADEME du DPE ; dernier départage, pour un classement indépendant de l'ordre d'arrivée. */
  dpeNumero: string | null;
};

export type ScoredCandidate = Candidate & CandidateScore;

/** Champs de la recherche utilisés pour noter un candidat. */
export type ScoringQuery = Pick<
  SearchQuery,
  | 'consoEpMin'
  | 'emissionGesMin'
  | 'surfaceMin'
  | 'surfaceMax'
  | 'etageMin'
  | 'dateDpe'
  | 'anneeConstruction'
  | 'nbNiveauMax'
  | 'nbLotsMin'
  | 'nbLotsMax'
> & {
  /** Énergie finale annuelle (kWh/an) lue sur l'annonce ; absente des anciennes recherches. */
  energieFinaleKwh?: number | null;
  /** Nombre d'étages de l'immeuble annoncé (« 3e étage sur 4 » → 4) ; absent des anciennes recherches. */
  nbNiveaux?: number | null;
  /** Type de bien recherché ; une maison n'a ni étage, ni niveaux d'immeuble, ni lots. Absent des anciennes recherches. */
  typeBien?: 'maison' | 'appartement' | null;
};

/** Champs du candidat utilisés pour le noter (un Candidate ou un NewCandidate). */
export type ScorableCandidate = Pick<
  Candidate,
  | 'consoEp'
  | 'emissionGes'
  | 'surfaceHabitable'
  | 'dateEtablissementDpe'
  | 'dateVisiteDiagnostiqueur'
  | 'dateReceptionDpe'
  | 'etageAdeme'
  | 'anneeConstructionAdeme'
  | 'periodeConstruction'
  | 'bdnbAnneeConstruction'
  | 'bdnbNbNiveau'
  | 'bdnbNbLots'
> & {
  /** Énergie finale annuelle du DPE (conso_5_usages_ef, kWh/an) ; absente des anciens candidats. */
  consoEfAdeme?: number | null;
  /** Portée du DPE ADEME ; absente / null pour les anciens candidats (traités comme un logement). */
  ademePortee?: 'immeuble' | 'logement' | null;
  /** Numéro ADEME du DPE (départage final) ; absent des anciens appels. */
  ademeNumero?: string | null;
};

/** Surface confirmée si l'écart relatif ne dépasse pas ±2 %. */
export const SURFACE_CONFIRM_TOLERANCE = 0.02;
/**
 * Surface « proche » de 2 % (exclu) à 8 % (inclus) : ni confirmée ni contredite. Au-delà de 8 %, contredite.
 * (Cas réel : annonce 54,98 m², DPE 51,2 m² = 6,9 % d'écart pour le bon logement.)
 */
export const SURFACE_NEAR_TOLERANCE = 0.08;
/** Énergie finale annuelle (kWh/an) confirmée à ±1 kWh (l'annonce arrondit ou tronque le total). */
export const ENERGIE_FINALE_TOLERANCE = 1;
/** Année de construction confirmée à ±1 an. */
export const ANNEE_TOLERANCE = 1;
/** Année précise du DPE : « proche » de 2 à 5 ans d'écart, « contredite » au-delà. */
export const ANNEE_NEAR_YEARS = 5;
/** Période du DPE seule : « proche » jusqu'à 3 ans hors période, « contredite » au-delà. */
export const ANNEE_PERIODE_NEAR_YEARS = 3;

/** Surface de référence saisie : milieu de la fenêtre [surfaceMin, surfaceMax]. */
export function surfaceTarget(query: Pick<ScoringQuery, 'surfaceMin' | 'surfaceMax'>): number | null {
  return query.surfaceMin != null && query.surfaceMax != null ? (query.surfaceMin + query.surfaceMax) / 2 : null;
}

/** Les trois dates ADEME connues d'un candidat (établissement, visite, réception). */
export function candidateDates(c: Pick<ScorableCandidate, 'dateEtablissementDpe' | 'dateVisiteDiagnostiqueur' | 'dateReceptionDpe'>): string[] {
  return [c.dateEtablissementDpe, c.dateVisiteDiagnostiqueur, c.dateReceptionDpe].filter(
    (d): d is string => d != null && d !== ''
  );
}

/**
 * Période ADEME (« avant 1948 », « 1948-1974 », « après 2021 ») -> bornes
 * [min, max] incluses ; `null` si illisible.
 */
export function parsePeriode(periode: string | null): [number, number] | null {
  if (!periode) return null;
  const avant = /avant\s+(\d{4})/i.exec(periode);
  if (avant) return [Number.NEGATIVE_INFINITY, Number(avant[1]) - 1];
  const apres = /apr[èe]s\s+(\d{4})/i.exec(periode);
  if (apres) return [Number(apres[1]) + 1, Number.POSITIVE_INFINITY];
  const plage = /(\d{4})\s*-\s*(\d{4})/.exec(periode);
  if (plage) return [Number(plage[1]), Number(plage[2])];
  return null;
}

export function fmt(n: number): string {
  return String(Math.round(n * 100) / 100).replace('.', ',');
}

/**
 * Évalue chaque critère saisi sur la recherche, puis en déduit un niveau :
 *  - « peu_probable » : au moins un critère saisi est contredit, SAUF une année contredite seule ;
 *  - « possible » aussi : une année contredite SEULE (aucune autre contradiction) plafonne à « Possible » ;
 *  - « tres_probable » : rien n'est contredit ET au moins un critère
 *    discriminant (surface ±2 %, date du DPE, année ±1 an) est confirmé ;
 *  - « possible » : rien n'est contredit, mais rien de discriminant n'est
 *    confirmé (conso et GES sont déjà des pré-filtres de la recherche : ils
 *    ne départagent pas les candidats).
 * Conso EP et émission GES apparaissent comme critères (confirmés dès que la
 * valeur du DPE est dans la fenêtre de lecture [n − 0,5 ; n + 1,0[ ; « non vérifiés » sinon) mais
 * ne sont jamais discriminants. La surface a trois bandes : ≤ 2 % confirmée, 2 à 8 % « proche »
 * (non vérifiée : elle ne contredit pas et ne peut pas, seule, porter un candidat à « Très probable »),
 * > 8 % contredite. L'étage ne contredit jamais : critère confirmé / non vérifié, jamais discriminant (etageIndicator).
 */
export function scoreCandidate(query: ScoringQuery, candidate: ScorableCandidate): CandidateScore {
  const criteria: Criterion[] = [];
  const add = (c: Criterion | null) => {
    if (c) criteria.push(c);
  };

  add(consoCriterion(query, candidate));
  add(gesCriterion(query, candidate));
  add(surfaceCriterion(query, candidate));
  add(dateCriterion(query, candidate));
  add(anneeCriterion(query, candidate));
  add(niveauxCriterion(query, candidate));
  add(niveauxTotalCriterion(query, candidate));
  add(lotsCriterion(query, candidate));
  add(energieCriterion(query, candidate));
  add(etageCriterion(query, candidate));

  const confirmed = criteria.filter((c) => c.status === 'confirmed');
  const contradicted = criteria.filter((c) => c.status === 'contradicted');
  const unverified = criteria.filter((c) => c.status === 'unverified');

  let level: ConfidenceLevel;
  if (contradicted.length > 1 || contradicted.some((c) => c.key !== 'annee')) level = 'peu_probable';
  // Une année contredite SEULE (rien d'autre de contredit) plafonne à « Possible » : les annonces donnent souvent
  // une année approximative alors que le DPE saisit l'année exacte ou une période.
  else if (contradicted.length === 1) {
    // Exception : l'énergie finale ET la date confirmées (deux preuves indépendantes, très sélectives) lèvent le plafond —
    // l'année est alors la seule divergence d'un DPE dont le total annuel et la date correspondent.
    const strong = confirmed.some((c) => c.key === 'energie') && confirmed.some((c) => c.key === 'date');
    level = strong ? 'tres_probable' : 'possible';
  }
  else if (confirmed.some((c) => c.discriminating)) level = 'tres_probable';
  else level = 'possible';

  // Un DPE d'immeuble ne dit pas quel appartement est le bon : jamais « Très probable » sans date confirmée.
  const immeuble = candidate.ademePortee === 'immeuble';
  if (immeuble && level === 'tres_probable' && !confirmed.some((c) => c.key === 'date')) level = 'possible';

  const consoRecalculee = estConsoRecalculee(query, candidate);
  const rang: ConfidenceLevel[] = ['peu_probable', 'possible', 'tres_probable'];
  if (consoRecalculee && rang.indexOf(level) > rang.indexOf(NIVEAU_MAX_CONSO_RECALCULEE)) level = NIVEAU_MAX_CONSO_RECALCULEE;

  const target = surfaceTarget(query);
  const surfaceGap =
    target != null && candidate.surfaceHabitable != null && !immeuble
      ? Math.abs(candidate.surfaceHabitable - target) / target
      : null;

  const dpeDate = candidateDates(candidate).reduce<string | null>((best, d) => (best == null || d > best ? d : best), null);
  return { criteria, confirmed, contradicted, unverified, level, etage: etageIndicator(query, candidate), surfaceGap, immeuble, dpeDate, dpeNumero: candidate.ademeNumero ?? null, consoRecalculee };
}

/**
 * Poids des contradictions pour le tri : une année contredite SEULE (candidat « Possible », cf. scoreCandidate) pèse
 * 0,5 — moins qu'une autre contradiction (1) —, pour qu'un « Possible » passe toujours avant un « Peu probable ».
 */
export function contradictionPenalty(score: Pick<CandidateScore, 'contradicted'>): number {
  const n = score.contradicted.length;
  return n === 1 && score.contradicted[0].key === 'annee' ? 0.5 : n;
}

/** Critères confirmés hors étage : l'étage n'ajoute rien au décompte (il ne départage qu'à confiance égale). */
function confirmedCount(s: Pick<CandidateScore, 'confirmed'>): number {
  return s.confirmed.filter((c) => c.key !== 'etage').length;
}

/** Étage confirmé : passe avant les autres à confiance égale (même niveau). Retourne un nombre négatif si `a` passe avant `b`. */
function compareEtage(a: Pick<CandidateScore, 'etage'>, b: Pick<CandidateScore, 'etage'>): number {
  const ea = a.etage?.status === 'confirmed';
  const eb = b.etage?.status === 'confirmed';
  return ea === eb ? 0 : ea ? -1 : 1;
}

/**
 * Tri par pertinence : moins de critères contredits d'abord, puis plus de
 * critères confirmés, puis surface la plus proche de celle saisie (les
 * surfaces inconnues en dernier). Retourne un nombre négatif si `a` passe
 * avant `b`.
 */
export function compareRelevance(a: CandidateScore, b: CandidateScore): number {
  const pa = contradictionPenalty(a);
  const pb = contradictionPenalty(b);
  if (pa !== pb) return pa - pb;
  if (a.immeuble !== b.immeuble) return a.immeuble ? 1 : -1; // un DPE d'immeuble passe toujours après les logements (à contradictions égales)
  if (confirmedCount(a) !== confirmedCount(b)) return confirmedCount(b) - confirmedCount(a);
  if (a.surfaceGap != null || b.surfaceGap != null) {
    if (a.surfaceGap == null) return 1;
    if (b.surfaceGap == null) return -1;
    if (a.surfaceGap !== b.surfaceGap) return a.surfaceGap - b.surfaceGap;
  }
  // À preuves égales, la consommation lue directement dans la base passe devant une consommation recalculée.
  if (!!a.consoRecalculee !== !!b.consoRecalculee) return a.consoRecalculee ? 1 : -1;
  // À confiance égale (même niveau), un étage confirmé passe avant les autres ; juste avant le départage par date.
  if (a.level === b.level) {
    const e = compareEtage(a, b);
    if (e !== 0) return e;
  }
  return compareTieBreak(a, b);
}

/**
 * Départage final, quand rien d'autre ne distingue deux candidats (même niveau, mêmes preuves, même écart de
 * surface ou aucune surface saisie) : 1. le DPE le plus récent d'abord (un bien actuellement en vente porte en
 * général un diagnostic récent ; un DPE sans date passe après), 2. le numéro ADEME croissant. Le résultat ne
 * dépend donc jamais de l'ordre d'arrivée des lignes ADEME : deux recherches identiques donnent le même classement.
 */
export function compareTieBreak(a: Pick<CandidateScore, 'dpeDate' | 'dpeNumero'>, b: Pick<CandidateScore, 'dpeDate' | 'dpeNumero'>): number {
  if (a.dpeDate !== b.dpeDate) {
    if (a.dpeDate == null) return 1;
    if (b.dpeDate == null) return -1;
    return a.dpeDate < b.dpeDate ? 1 : -1;
  }
  if (a.dpeNumero !== b.dpeNumero) {
    if (a.dpeNumero == null) return 1;
    if (b.dpeNumero == null) return -1;
    return a.dpeNumero < b.dpeNumero ? -1 : 1;
  }
  return 0;
}

/**
 * Poids de preuve d'un candidat avant BDNB : date confirmée 3 (un jour précis : très sélectif), surface ±2 %
 * confirmée 2, énergie finale confirmée 2 (jamais au-dessus d'une contradiction : le tri compare d'abord `contradictionPenalty`), surface « proche » 1, année confirmée 1. Conso et GES : 0 (la fenêtre de lecture élargie les
 * confirme pour presque toutes les lignes, ils ne départagent plus).
 */
export function evidenceWeight(score: Pick<CandidateScore, 'criteria'>): number {
  let w = 0;
  for (const c of score.criteria) {
    if (c.key === 'date' && c.status === 'confirmed') w += 3;
    else if (c.key === 'energie' && c.status === 'confirmed') w += 2;
    else if (c.key === 'surface' && c.status === 'confirmed') w += 2;
    else if (c.key === 'surface' && c.near) w += 1;
    else if (c.key === 'annee' && c.status === 'confirmed') w += 1;
  }
  return w;
}

/**
 * Pré-classement AVANT le plafond d'enrichissement BDNB (BDNB_ENRICHMENT_LIMIT = 25 clés). La fenêtre de
 * lecture élargie ajoute ~25 % de lignes (Marseille, 148/32 : 203 → 252) alors que seules 25 clés sont
 * enrichies : le vrai bien ne doit pas être éliminé avant. L'ordre favorise donc date et surface :
 *   1. moins de critères contredits (date, surface, année : seuls connus avant BDNB) ;
 *   2. plus de preuve (`evidenceWeight` : date 3 > surface ±2 % 2 > surface « proche » 1 = année 1) ;
 *   3. écart de surface le plus faible (les surfaces inconnues en dernier) ;
 *   4. plus de critères confirmés au total (en dernier : conso/GES).
 * Retourne un nombre négatif si `a` passe avant `b`. L'ordre d'arrivée ADEME reste le dernier départage
 * (tri stable, cf. app/api/queries/route.ts).
 */
export function comparePreRank(a: CandidateScore, b: CandidateScore): number {
  const pa = contradictionPenalty(a);
  const pb = contradictionPenalty(b);
  if (pa !== pb) return pa - pb;
  if (a.immeuble !== b.immeuble) return a.immeuble ? 1 : -1;
  const wa = evidenceWeight(a);
  const wb = evidenceWeight(b);
  if (wa !== wb) return wb - wa;
  if (a.surfaceGap != null || b.surfaceGap != null) {
    if (a.surfaceGap == null) return 1;
    if (b.surfaceGap == null) return -1;
    if (a.surfaceGap !== b.surfaceGap) return a.surfaceGap - b.surfaceGap;
  }
  if (confirmedCount(a) !== confirmedCount(b)) return confirmedCount(b) - confirmedCount(a);
  if (a.level === b.level) {
    const e = compareEtage(a, b);
    if (e !== 0) return e;
  }
  return compareTieBreak(a, b);
}

/** Fenêtre de lecture conso / GES [n − 0,5 ; n + 1,0[ : définie dans lib/reading-window.ts (partagée avec la requête ADEME). */
const within = inReadingWindow;

/**
 * La recherche n'ajoute hors de la fenêtre de lecture que des lignes recalculées (lib/ademe.ts), et seulement quand les
 * émissions sont saisies : la valeur stockée hors fenêtre, avec le bon GES, est donc une consommation recalculée.
 */
export function estConsoRecalculee(query: ScoringQuery, c: Pick<ScorableCandidate, 'consoEp' | 'emissionGes'>): boolean {
  if (query.consoEpMin == null || query.emissionGesMin == null || c.consoEp == null || c.emissionGes == null) return false;
  return !within(c.consoEp, query.consoEpMin) && within(c.emissionGes, query.emissionGesMin) && estDansFenetreRecalcul(c.consoEp, query.consoEpMin);
}

function consoCriterion(query: ScoringQuery, c: ScorableCandidate): Criterion | null {
  if (query.consoEpMin == null) return null;
  const label = `Conso ${fmt(query.consoEpMin)} kWh/m²/an`;
  if (c.consoEp == null) return { key: 'conso', label, status: 'unverified', discriminating: false };
  if (estConsoRecalculee(query, c)) return { key: 'conso', label: `${label} (recalculée)`, status: 'confirmed', discriminating: false };
  return {
    key: 'conso',
    label,
    status: within(c.consoEp, query.consoEpMin) ? 'confirmed' : 'unverified',
    discriminating: false,
  };
}

function gesCriterion(query: ScoringQuery, c: ScorableCandidate): Criterion | null {
  if (query.emissionGesMin == null) return null;
  const label = `Émission GES ${fmt(query.emissionGesMin)} kg CO₂/m²/an`;
  if (c.emissionGes == null) return { key: 'ges', label, status: 'unverified', discriminating: false };
  return {
    key: 'ges',
    label,
    status: within(c.emissionGes, query.emissionGesMin) ? 'confirmed' : 'unverified',
    discriminating: false,
  };
}

/**
 * Étage (ne contredit jamais) ; null pour une maison. Règles, dans l'ordre :
 *  - annonce sans étage : « Étage non renseigné » (information seule) ;
 *  - DPE d'immeuble : non comparable (le « 0 » n'est qu'une valeur par défaut) ;
 *  - DPE sans étage : « Étage absent du DPE » ;
 *  - DPE à 0 : annonce 0 → non vérifié (0 est la valeur par défaut du DPE) ; annonce ≥ 1 → non comparable ;
 *  - DPE non nul : égal à l'annonce → confirmé ; différent → non vérifié, « souvent peu fiable ».
 */
export function etageIndicator(query: ScoringQuery, c: ScorableCandidate): EtageIndicator | null {
  if (query.typeBien === 'maison') return null; // une maison n'a pas d'étage : ni indicateur, ni critère, ni départage
  const annonce = query.etageMin;
  if (annonce == null) return { status: 'not_entered', label: COPY.results.etageNotEntered };
  if (c.ademePortee === 'immeuble') return { status: 'non_comparable', label: COPY.results.etageNonComparableImmeuble };
  const dpe = c.etageAdeme;
  if (dpe == null) return { status: 'absent', label: COPY.results.etageAbsentDpe };
  if (dpe === 0) {
    return annonce === 0
      ? { status: 'unverified', label: COPY.results.etageGroundBoth }
      : { status: 'non_comparable', label: COPY.results.etageNonComparableZero };
  }
  if (dpe === annonce) return { status: 'confirmed', label: COPY.results.etageConfirmed(etageLabel(annonce)) };
  return { status: 'unverified', label: COPY.results.etageDifferent(annonce, dpe) };
}

/** Critère d'étage : seulement pour confirmé / non vérifié ; jamais discriminant, jamais contredit. */
function etageCriterion(query: ScoringQuery, c: ScorableCandidate): Criterion | null {
  const ind = etageIndicator(query, c);
  if (!ind || ind.status !== 'confirmed' && ind.status !== 'unverified') return null;
  return { key: 'etage', label: ind.label, status: ind.status, discriminating: false };
}

function surfaceCriterion(query: ScoringQuery, c: ScorableCandidate): Criterion | null {
  const target = surfaceTarget(query);
  if (target == null) return null;
  const label = `Surface ${fmt(target)} m² (±${SURFACE_CONFIRM_TOLERANCE * 100} %)`;
  // DPE de l'immeuble entier : sa surface n'est pas celle d'un logement, elle ne se compare pas à l'annonce (ni confirmée ni contredite).
  if (c.ademePortee === 'immeuble') {
    const l = c.surfaceHabitable != null ? `Surface : DPE de l'immeuble entier (${fmt(c.surfaceHabitable)} m²), non comparable` : "Surface : DPE de l'immeuble entier, non comparable";
    return { key: 'surface', label: l, status: 'unverified', discriminating: true };
  }
  if (c.surfaceHabitable == null) return { key: 'surface', label, status: 'unverified', discriminating: true };
  const gap = Math.abs(c.surfaceHabitable - target) / target;
  // Trois bandes : ≤ 2 % confirmée ; 2 à 8 % « proche » (ni confirmée ni contredite) ; > 8 % contredite.
  if (gap <= SURFACE_CONFIRM_TOLERANCE + 1e-9) return { key: 'surface', label, status: 'confirmed', discriminating: true };
  if (gap <= SURFACE_NEAR_TOLERANCE + 1e-9) {
    return { key: 'surface', label: `surface proche : ${fmt(c.surfaceHabitable)} m² dans le DPE`, status: 'unverified', discriminating: true, near: true };
  }
  return { key: 'surface', label: `${label} — ce logement : ${fmt(c.surfaceHabitable)} m²`, status: 'contradicted', discriminating: true };
}

/**
 * La date saisie peut être celle de l'établissement, de la visite du
 * diagnostiqueur ou de la réception du DPE (l'annonce n'indique pas
 * laquelle) : confirmée si l'une des trois correspond, contredite si les
 * dates connues ne correspondent à aucune, non vérifiée si aucune n'est connue.
 */
function dateCriterion(query: ScoringQuery, c: ScorableCandidate): Criterion | null {
  if (!query.dateDpe) return null;
  const label = `DPE du ${formatDate(query.dateDpe)}`;
  const dates = candidateDates(c);
  if (dates.length === 0) return { key: 'date', label, status: 'unverified', discriminating: true };
  if (dates.includes(query.dateDpe)) return { key: 'date', label, status: 'confirmed', discriminating: true };
  const own = c.dateEtablissementDpe ?? dates[0];
  return { key: 'date', label: `${label} — ce DPE : ${formatDate(own)}`, status: 'contradicted', discriminating: true };
}

/**
 * Année saisie = année du bâtiment. Sources : BDNB (bâtiment) et DPE ADEME (son année déclarée, sinon seulement sa
 * période). Trois bandes par source (comme la surface) :
 *  - année précise : écart ≤ 1 an « confirmé » ; 2 à 5 ans « proche » (non vérifié, `near`) ; > 5 ans « contredit »
 *    (« année différente : 1920 (DPE) ») ;
 *  - période seule : année dans la période, à 1 an près, « non vérifié » (trop large pour confirmer) ; hors période
 *    de 2 à 3 ans « proche » ; au-delà de 3 ans « contredit » (« année différente : période du DPE avant 1948 »).
 * Deux sources (BDNB et DPE) : confirmée / « proche » si UNE source l'est ; contredite seulement si TOUTES les sources
 * disponibles la contredisent (libellé « année différente : 1904 (BDNB) et 1920 (DPE) », source nommée si une seule).
 * Une année « proche » ne confirme ni ne contredit : elle ne peut jamais rendre « Très probable » à elle seule.
 */
function anneeCriterion(query: ScoringQuery, c: ScorableCandidate): Criterion | null {
  if (query.anneeConstruction == null) return null;
  const target = query.anneeConstruction;
  const label = `Construit en ${target} (±${ANNEE_TOLERANCE} an)`;
  // Deux sources indépendantes : la BDNB (année « Construit en » du BÂTIMENT) et le DPE lui-même (son année précise,
  // sinon sa PÉRIODE). L'année n'est « contredite » que si TOUTES les sources disponibles la contredisent : une seule
  // source confirmée ou « proche » suffit à ne pas la contredire (BDNB 1904 et DPE 1950 pour 1950 : confirmée).
  type Part = { text: string; verdict: 'confirmed' | 'inside' | 'near' | 'contradicted' };
  const parts: Part[] = [];
  const precise = (year: number, src: string): Part => {
    const gap = Math.abs(year - target);
    const verdict = gap <= ANNEE_TOLERANCE ? 'confirmed' : gap <= ANNEE_NEAR_YEARS ? 'near' : 'contradicted';
    return { text: `${year} (${src})`, verdict };
  };
  if (c.bdnbAnneeConstruction != null) parts.push(precise(c.bdnbAnneeConstruction, 'BDNB'));
  if (c.anneeConstructionAdeme != null) parts.push(precise(c.anneeConstructionAdeme, 'DPE'));
  else {
    const periode = parsePeriode(c.periodeConstruction);
    if (periode) {
      // Distance à la période : 0 dans la période, sinon nombre d'années jusqu'à la borne la plus proche.
      const gap = target < periode[0] ? periode[0] - target : target > periode[1] ? target - periode[1] : 0;
      // Une période est trop large pour CONFIRMER : dans la période (à 1 an près) elle reste « non vérifiée ».
      const verdict = gap <= ANNEE_TOLERANCE ? 'inside' : gap <= ANNEE_PERIODE_NEAR_YEARS ? 'near' : 'contradicted';
      parts.push({ text: `période du DPE ${c.periodeConstruction}`, verdict });
    }
  }
  if (parts.length === 0) return { key: 'annee', label, status: 'unverified', discriminating: true };
  if (parts.some((p) => p.verdict === 'confirmed')) return { key: 'annee', label, status: 'confirmed', discriminating: true };
  if (parts.some((p) => p.verdict === 'inside')) return { key: 'annee', label, status: 'unverified', discriminating: true };
  const near = parts.filter((p) => p.verdict === 'near');
  if (near.length > 0) {
    return { key: 'annee', label: `année proche : ${near.map((p) => p.text).join(' et ')}`, status: 'unverified', discriminating: true, near: true };
  }
  return { key: 'annee', label: `année différente : ${parts.map((p) => p.text).join(' et ')}`, status: 'contradicted', discriminating: true };
}

/**
 * Énergie finale annuelle (kWh/an, total) lue sur l'annonce, comparée à `conso_5_usages_ef` du DPE à ±1 kWh. BONUS : elle
 * peut être « confirmée » mais JAMAIS « contredite » (l'annonce peut afficher autre chose : énergie primaire, coût…), un écart
 * ou une valeur absente la laisse « non vérifiée ». Très sélective (Marseille : 28 lignes entre 7414 et 7416 contre 203
 * pour conso + GES), donc discriminante.
 */
function energieCriterion(query: ScoringQuery, c: ScorableCandidate): Criterion | null {
  if (query.energieFinaleKwh == null) return null;
  const target = query.energieFinaleKwh;
  const label = `Énergie finale ${fmt(target)} kWh/an`;
  const ok = c.consoEfAdeme != null && Math.abs(c.consoEfAdeme - target) <= ENERGIE_FINALE_TOLERANCE + 1e-6;
  return { key: 'energie', label, status: ok ? 'confirmed' : 'unverified', discriminating: true };
}

/**
 * Nombre d'étages de l'immeuble (« 3e étage sur 4 » → 4), comparé au nombre de niveaux BDNB, à un niveau près (la BDNB
 * compte le rez-de-chaussée : une annonce de 4 étages sans rez-de-chaussée donne 5 niveaux BDNB) :
 *  - écart d'un niveau au plus (BDNB = N−1, N ou N+1) : confirmé, jamais contredit ;
 *  - BDNB absente : non vérifié ;
 *  - écart de 2 ou plus, dans un sens comme dans l'autre : non vérifié (« non comparable »), jamais contredit pour cela ;
 *  - contredit seulement si c'est impossible : la BDNB donne moins de niveaux que l'étage de l'annonce.
 * Jamais discriminant (ne départage pas les adresses du même DPE).
 */
function niveauxTotalCriterion(query: ScoringQuery, c: ScorableCandidate): Criterion | null {
  const n = query.nbNiveaux;
  if (n == null) return null;
  const b = c.bdnbNbNiveau;
  // Les deux sources sont nommées : d'où vient chaque valeur, et pourquoi la comparaison n'est pas toujours possible.
  const etages = `${n} étage${n > 1 ? 's' : ''}`;
  const base = b == null ? `Immeuble : ${etages} dans l'annonce, niveaux non renseignés dans la BDNB` : `Immeuble : ${etages} dans l'annonce, ${b} niveau${b > 1 ? 'x' : ''} dans la BDNB`;
  const mk = (status: Criterion['status'], label: string): Criterion => ({ key: 'niveauxTotal', label, status, discriminating: false });
  if (b == null) return mk('unverified', base);
  if (b >= n - 1 && b <= n + 1) return mk('confirmed', base);
  if (query.etageMin != null && b < query.etageMin) return mk('contradicted', base);
  return mk('unverified', `${base} (non comparable)`);
}

function niveauxCriterion(query: ScoringQuery, c: ScorableCandidate): Criterion | null {
  if (query.nbNiveauMax == null) return null;
  const label = `Immeuble de ${query.nbNiveauMax} niveaux max`;
  if (c.bdnbNbNiveau == null) return { key: 'niveaux', label, status: 'unverified', discriminating: false };
  return {
    key: 'niveaux',
    label,
    status: c.bdnbNbNiveau <= query.nbNiveauMax ? 'confirmed' : 'contradicted',
    discriminating: false,
  };
}

function lotsCriterion(query: ScoringQuery, c: ScorableCandidate): Criterion | null {
  if (query.nbLotsMin == null && query.nbLotsMax == null) return null;
  const label = `Nb de logements ${query.nbLotsMin ?? '–'} à ${query.nbLotsMax ?? '–'}`;
  if (c.bdnbNbLots == null) return { key: 'lots', label, status: 'unverified', discriminating: false };
  const ok =
    (query.nbLotsMin == null || c.bdnbNbLots >= query.nbLotsMin) &&
    (query.nbLotsMax == null || c.bdnbNbLots <= query.nbLotsMax);
  return { key: 'lots', label, status: ok ? 'confirmed' : 'contradicted', discriminating: false };
}

/** YYYY-MM-DD -> JJ/MM/AAAA (la chaîne d'origine si le format est inattendu). */
export function formatDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}
