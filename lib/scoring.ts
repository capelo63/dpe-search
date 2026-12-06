import type { Candidate, SearchQuery } from '@/types/dpe';

/**
 * Confiance par critères vérifiés (fiabilité du moteur). Un critère n'est
 * plus « réussi par défaut » quand la donnée manque :
 *  - confirmed    : la donnée existe et correspond ;
 *  - contradicted : la donnée existe et ne correspond pas ;
 *  - unverified   : la donnée manque (ou n'est qu'approchante) — le critère
 *                   sort du score, il ne confirme ni ne contredit.
 */
export type CriterionStatus = 'confirmed' | 'contradicted' | 'unverified';

export type CriterionKey = 'conso' | 'ges' | 'surface' | 'date' | 'annee' | 'niveaux' | 'lots';

export type Criterion = {
  key: CriterionKey;
  label: string;
  status: CriterionStatus;
  /** Critère « discriminant » : peut à lui seul porter un candidat à « Très probable ». */
  discriminating: boolean;
};

export type ConfidenceLevel = 'tres_probable' | 'possible' | 'peu_probable';

/**
 * Indicateur d'étage, affiché sur la carte. N'est PAS un critère : il n'entre
 * ni dans confirmed / contradicted / unverified, ni dans le niveau, ni dans
 * le classement — l'étage ne doit jamais éliminer ni départager un candidat
 * (absent ou numéroté autrement dans bien des DPE).
 */
export type EtageIndicator = {
  status: 'confirmed' | 'absent' | 'different';
  label: string;
};

export type CandidateScore = {
  /** Seulement les critères saisis sur la recherche (les autres n'existent pas). */
  criteria: Criterion[];
  confirmed: Criterion[];
  contradicted: Criterion[];
  unverified: Criterion[];
  level: ConfidenceLevel;
  /** Indicateur d'étage (`null` si aucun étage saisi). Sans effet sur le niveau ni le tri. */
  etage: EtageIndicator | null;
  /** Écart relatif de surface par rapport à la surface saisie (0 = identique), `null` si inconnu. */
  surfaceGap: number | null;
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
>;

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
>;

/** Surface confirmée si l'écart relatif ne dépasse pas ±2 %. */
export const SURFACE_CONFIRM_TOLERANCE = 0.02;
/** Année de construction confirmée à ±1 an. */
export const ANNEE_TOLERANCE = 1;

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

function fmt(n: number): string {
  return String(Math.round(n * 100) / 100).replace('.', ',');
}

/**
 * Évalue chaque critère saisi sur la recherche, puis en déduit un niveau :
 *  - « peu_probable » : au moins un critère saisi est contredit ;
 *  - « tres_probable » : rien n'est contredit ET au moins un critère
 *    discriminant (surface ±2 %, date du DPE, année ±1 an) est confirmé ;
 *  - « possible » : rien n'est contredit, mais rien de discriminant n'est
 *    confirmé (conso et GES sont déjà des pré-filtres de la recherche : ils
 *    ne départagent pas les candidats).
 * Conso EP et émission GES apparaissent comme critères (confirmés dès que la
 * valeur du DPE arrondie est celle saisie, soit ±0,5 ; « non vérifiés » sinon) mais
 * ne sont jamais discriminants. L'étage n'est pas un critère : simple indicateur (etageIndicator).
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
  add(lotsCriterion(query, candidate));

  const confirmed = criteria.filter((c) => c.status === 'confirmed');
  const contradicted = criteria.filter((c) => c.status === 'contradicted');
  const unverified = criteria.filter((c) => c.status === 'unverified');

  let level: ConfidenceLevel;
  if (contradicted.length > 0) level = 'peu_probable';
  else if (confirmed.some((c) => c.discriminating)) level = 'tres_probable';
  else level = 'possible';

  const target = surfaceTarget(query);
  const surfaceGap =
    target != null && candidate.surfaceHabitable != null
      ? Math.abs(candidate.surfaceHabitable - target) / target
      : null;

  return { criteria, confirmed, contradicted, unverified, level, etage: etageIndicator(query, candidate), surfaceGap };
}

/**
 * Tri par pertinence : moins de critères contredits d'abord, puis plus de
 * critères confirmés, puis surface la plus proche de celle saisie (les
 * surfaces inconnues en dernier). Retourne un nombre négatif si `a` passe
 * avant `b`.
 */
export function compareRelevance(a: CandidateScore, b: CandidateScore): number {
  if (a.contradicted.length !== b.contradicted.length) return a.contradicted.length - b.contradicted.length;
  if (a.confirmed.length !== b.confirmed.length) return b.confirmed.length - a.confirmed.length;
  if (a.surfaceGap == null && b.surfaceGap == null) return 0;
  if (a.surfaceGap == null) return 1;
  if (b.surfaceGap == null) return -1;
  return a.surfaceGap - b.surfaceGap;
}

/** Écart d'arrondi toléré sur conso et GES (la valeur d'une annonce est arrondie). */
export const ROUNDING_TOLERANCE = 0.5;
const within = (value: number, target: number) => Math.abs(value - target) <= ROUNDING_TOLERANCE + 1e-6;

function consoCriterion(query: ScoringQuery, c: ScorableCandidate): Criterion | null {
  if (query.consoEpMin == null) return null;
  const label = `Conso ${fmt(query.consoEpMin)} kWh/m²/an`;
  if (c.consoEp == null) return { key: 'conso', label, status: 'unverified', discriminating: false };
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

function etageText(n: number): string {
  return n === 0 ? 'Rez-de-chaussée' : `Étage ${n}`;
}

/**
 * Indicateur d'étage (jamais un critère, jamais un filtre) : « Étage 5
 * confirmé », « Étage non renseigné » ou « Étage différent (le DPE indique 3) ».
 */
export function etageIndicator(query: ScoringQuery, c: ScorableCandidate): EtageIndicator | null {
  if (query.etageMin == null) return null;
  if (c.etageAdeme == null) return { status: 'absent', label: 'Étage non renseigné' };
  if (c.etageAdeme === query.etageMin) return { status: 'confirmed', label: `${etageText(query.etageMin)} confirmé` };
  return { status: 'different', label: `Étage différent (le DPE indique ${c.etageAdeme})` };
}

function surfaceCriterion(query: ScoringQuery, c: ScorableCandidate): Criterion | null {
  const target = surfaceTarget(query);
  if (target == null) return null;
  const label = `Surface ${fmt(target)} m² (±${SURFACE_CONFIRM_TOLERANCE * 100} %)`;
  if (c.surfaceHabitable == null) return { key: 'surface', label, status: 'unverified', discriminating: true };
  const gap = Math.abs(c.surfaceHabitable - target) / target;
  return {
    key: 'surface',
    label: gap <= SURFACE_CONFIRM_TOLERANCE ? label : `${label} — ce logement : ${fmt(c.surfaceHabitable)} m²`,
    status: gap <= SURFACE_CONFIRM_TOLERANCE ? 'confirmed' : 'contradicted',
    discriminating: true,
  };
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
 * Année saisie = année du bâtiment, à ±1 an. Source : BDNB, sinon l'année
 * déclarée dans le DPE ADEME, sinon seulement la période ADEME (une période
 * compatible reste « non vérifiée » : trop large pour confirmer ; une
 * période incompatible contredit).
 */
function anneeCriterion(query: ScoringQuery, c: ScorableCandidate): Criterion | null {
  if (query.anneeConstruction == null) return null;
  const target = query.anneeConstruction;
  const label = `Construit en ${target} (±${ANNEE_TOLERANCE} an)`;
  const year = c.bdnbAnneeConstruction ?? c.anneeConstructionAdeme;
  if (year != null) {
    const ok = Math.abs(year - target) <= ANNEE_TOLERANCE;
    return {
      key: 'annee',
      label: ok ? label : `${label} — ce bâtiment : ${year}`,
      status: ok ? 'confirmed' : 'contradicted',
      discriminating: true,
    };
  }
  const periode = parsePeriode(c.periodeConstruction);
  if (periode) {
    const compatible = target >= periode[0] - ANNEE_TOLERANCE && target <= periode[1] + ANNEE_TOLERANCE;
    return {
      key: 'annee',
      label: compatible ? label : `${label} — période du DPE : ${c.periodeConstruction}`,
      status: compatible ? 'unverified' : 'contradicted',
      discriminating: true,
    };
  }
  return { key: 'annee', label, status: 'unverified', discriminating: true };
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
