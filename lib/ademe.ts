import { z } from 'zod';
import { validPosition } from './geo-france';
import { inseeCodesForPostalCode } from './communes';
import { MARSEILLE_CODES_POSTAUX } from './arrondissements';
import type { TypeBien } from '@/types/dpe';
import { inReadingWindow, readingRangeClause } from './reading-window';
import { CHAMPS_ENERGIE, correspondApresRecalcul, fenetreRecalcul, type LigneEnergie } from './energie-primaire';
import { logId } from './log-id';

// Voir docs/api-notes.md pour le détail des pièges (WAF, champ de filtre
// retenu, taille de page) découverts pendant la vérification API.
const ADEME_BASE = 'https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines';
const USER_AGENT = 'dpe-search/0.1 (+contact: contact@whereislebien.fr)';

// Fenêtre de lecture conso / GES : [n − 0,5 ; n + 1,0[ (lib/reading-window.ts, partagée avec le
// scoring). Les étiquettes ne sont plus saisies (calculées, cf. lib/dpe-labels.ts), donc plus filtrées
// côté ADEME — seules les valeurs numériques comptent. L'annonce affiche un entier alors que l'ADEME
// stocke des décimales (~47 % des DPE pour la conso, ~10 % pour le GES) : l'entier est ARRONDI
// (148,4 → 148) ou TRONQUÉ (148,9 → 148) selon le portail, d'où une borne haute à n + 1 exclu.
// Mesuré sur données réelles Marseille (lignes ADEME, avant → après) : SeLoger 172/26 35 → 52 ;
// Figaro 177/29 31 → 42 ; Bien'ici 148/32 203 → 252. Une SEULE requête, sans repli conditionnel ; le
// volume est maîtrisé en aval (pré-classement, enrichissement BDNB plafonné, 100 meilleures adresses :
// cf. app/api/queries/route.ts).

export const ademeSignatureSchema = z.object({
  consoEp: z.number(),
  emissionGes: z.number().optional(),
});
export type AdemeSignature = z.infer<typeof ademeSignatureSchema>;

export type AdemeMatch = {
  numeroDpe: string;
  identifiantBan: string | null;
  adresseBan: string;
  codePostalBan: string | null;
  codeInseeBan: string;
  etiquetteDpe: string;
  etiquetteGes: string;
  consoEp: number;
  emissionGes: number;
  surfaceHabitable: number | null;
  typeBatiment: string | null;
  /** Portée du DPE : « immeuble » (diagnostic de l'immeuble entier) ou « logement ». Voir `detectPortee`. */
  portee: 'immeuble' | 'logement';
  dateEtablissementDpe: string | null;
  dateVisiteDiagnostiqueur: string | null;
  dateReceptionDpe: string | null;
  anneeConstruction: number | null;
  periodeConstruction: string | null;
  numeroEtageAppartement: number | null;
  /** Énergie finale annuelle du DPE (conso_5_usages_ef, kWh/an — total, pas par m²). */
  consoEf: number | null;
  latitude: number | null;
  longitude: number | null;
};

const SELECT_FIELDS = [
  'numero_dpe',
  'identifiant_ban',
  'adresse_ban',
  'code_postal_ban',
  'code_insee_ban',
  'etiquette_dpe',
  'etiquette_ges',
  'conso_5_usages_par_m2_ep',
  'emission_ges_5_usages_par_m2',
  'surface_habitable_logement',
  'surface_habitable_immeuble',
  'type_batiment',
  'date_etablissement_dpe',
  'date_visite_diagnostiqueur',
  'date_reception_dpe',
  'annee_construction',
  'periode_construction',
  'numero_etage_appartement',
  'conso_5_usages_ef',
  '_geopoint',
  'coordonnee_cartographique_x_ban',
  'coordonnee_cartographique_y_ban',
].join(',');

export type RawAdemeLine = LigneEnergie & {
  numero_dpe: string;
  identifiant_ban?: string | null;
  adresse_ban?: string;
  code_postal_ban?: string | null;
  code_insee_ban: string;
  etiquette_dpe: string;
  etiquette_ges: string;
  conso_5_usages_par_m2_ep: number;
  emission_ges_5_usages_par_m2: number;
  surface_habitable_logement?: number;
  surface_habitable_immeuble?: number;
  type_batiment?: string;
  date_etablissement_dpe?: string;
  date_visite_diagnostiqueur?: string;
  date_reception_dpe?: string;
  annee_construction?: number | string;
  periode_construction?: string;
  numero_etage_appartement?: number | string;
  conso_5_usages_ef?: number | string | null;
  _geopoint?: string; // "lat,lon"
  /** Lambert-93 de l'adresse BAN : 0 et 0 quand l'adresse n'a pas été géocodée (le `_geopoint` est alors la reprojection de (0, 0)). */
  coordonnee_cartographique_x_ban?: number | string | null;
  coordonnee_cartographique_y_ban?: number | string | null;
};

// Plus grand qu'aucun logement individuel plausible : au-delà,
// il s'agit très probablement d'une confusion diagnostiqueur avec la surface
// de l'immeuble entier plutôt que du logement (même logique que
// MAX_PLAUSIBLE_NB_NIVEAU dans lib/bdnb.ts). La comparaison arrondit d'abord
// la valeur (comme lib/bdnb.ts) : un bruit décimal juste au-dessus de 500
// (ex. 500.1) ne doit pas être rejeté, seule une valeur dont l'entier le
// plus proche dépasse le seuil est une aberration certaine.
const MAX_PLAUSIBLE_SURFACE_HABITABLE = 500;

/** Plafond de la surface d'un DPE d'immeuble entier (affichée telle quelle, jamais comparée à l'annonce). */
const MAX_SURFACE_IMMEUBLE = 200_000;

/**
 * DPE d'immeuble entier (et non d'un logement) : `type_batiment` « immeuble », ou seule la surface de l'immeuble est
 * renseignée (pas de surface du logement). Un tel DPE ne dit pas quel appartement est le bon.
 */
export function detectPortee(line: Pick<RawAdemeLine, 'type_batiment' | 'surface_habitable_logement' | 'surface_habitable_immeuble'>): 'immeuble' | 'logement' {
  if (typeof line.type_batiment === 'string' && /immeuble/i.test(line.type_batiment)) return 'immeuble';
  if (line.surface_habitable_logement == null && line.surface_habitable_immeuble != null) return 'immeuble';
  return 'logement';
}

function sanitizeSurfaceHabitable(value: number | null, numeroDpe: string, portee: 'immeuble' | 'logement' = 'logement'): number | null {
  if (portee === 'immeuble') return value != null && value > 0 && value <= MAX_SURFACE_IMMEUBLE ? value : null;
  if (value != null && Math.round(value) > MAX_PLAUSIBLE_SURFACE_HABITABLE) {
    console.warn(
      `[lib/ademe] surface_habitable=${value} rejetée pour ${logId(numeroDpe)} ` +
        `(> ${MAX_PLAUSIBLE_SURFACE_HABITABLE} m², probable aberration) — remplacée par null.`
    );
    return null;
  }
  return value;
}

/**
 * Les colonnes Supabase `date_*` (type date) et `ademe_annee_construction`
 * (integer) rejettent toute valeur mal formée (HTTP 500 sur POST
 * /api/queries). ADEME renvoie parfois du texte libre ou un décimal : on
 * neutralise en `null` plutôt que de faire échouer toute la recherche.
 */
export function sanitizeAdemeDate(value: unknown, today: Date = new Date()): string | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  // Une date de DPE ne peut pas être dans le futur : les valeurs sentinelles (« 9999-12-31 », 4 lignes en France, et ~55 visites
  // datées de 2027 ou plus) sont ignorées, avec un jour de marge pour le décalage horaire.
  if (date.getTime() > today.getTime() + 24 * 3600 * 1000) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export function sanitizeAdemeAnnee(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < 1000 || n > 2100) return null;
  return n;
}

/** Étage ADEME (colonne integer) : entier plausible, sinon null. */
export function sanitizeAdemeEtage(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isInteger(n) && n >= -5 && n <= 100 ? n : null;
}

/** Énergie finale annuelle (kWh/an) : un nombre positif plausible, sinon null (colonne numeric côté Supabase). */
export function sanitizeAdemeConsoEf(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 && n < 1_000_000 ? n : null;
}

export function normalizeAdemeLine(line: RawAdemeLine): AdemeMatch {
  const [latStr, lonStr] = (line._geopoint ?? '').split(',');
  const notGeocoded = Number(line.coordonnee_cartographique_x_ban) === 0 && Number(line.coordonnee_cartographique_y_ban) === 0;
  const pos = notGeocoded ? null : validPosition(latStr ? Number(latStr) : NaN, lonStr ? Number(lonStr) : NaN);
  const portee = detectPortee(line);
  const surfaceHabitable = sanitizeSurfaceHabitable(
    // DPE d'immeuble : la surface affichée est celle de l'immeuble (29 lignes réelles à Marseille portent aussi une surface de logement).
    portee === 'immeuble'
      ? line.surface_habitable_immeuble ?? line.surface_habitable_logement ?? null
      : line.surface_habitable_logement ?? line.surface_habitable_immeuble ?? null,
    line.numero_dpe,
    portee
  );
  return {
    numeroDpe: line.numero_dpe,
    identifiantBan: line.identifiant_ban ?? null,
    adresseBan: line.adresse_ban ?? '',
    codePostalBan: line.code_postal_ban ?? null,
    codeInseeBan: line.code_insee_ban,
    etiquetteDpe: line.etiquette_dpe,
    etiquetteGes: line.etiquette_ges,
    consoEp: line.conso_5_usages_par_m2_ep,
    emissionGes: line.emission_ges_5_usages_par_m2,
    surfaceHabitable,
    typeBatiment: line.type_batiment ?? null,
    portee,
    dateEtablissementDpe: sanitizeAdemeDate(line.date_etablissement_dpe),
    dateVisiteDiagnostiqueur: sanitizeAdemeDate(line.date_visite_diagnostiqueur),
    dateReceptionDpe: sanitizeAdemeDate(line.date_reception_dpe),
    anneeConstruction: sanitizeAdemeAnnee(line.annee_construction),
    periodeConstruction: line.periode_construction ?? null,
    numeroEtageAppartement: sanitizeAdemeEtage(line.numero_etage_appartement),
    consoEf: sanitizeAdemeConsoEf(line.conso_5_usages_ef),
    latitude: pos?.latitude ?? null,
    longitude: pos?.longitude ?? null,
  };
}

/** Lignes par page ADEME (`size`). */
const PAGE_SIZE = 2000;
/** Plafond de lignes lues par recherche (3 pages) : au-delà, la liste est tronquée et l'utilisateur en est averti. */
export const MAX_ADEME_ROWS = 6000;
/** Au plus 8 pages suivies (garde-fou si `total` est incohérent). */
const MAX_PAGES = 8;

/** Erreur HTTP de l'ADEME (le statut permet de reconnaître le pare-feu : 403). */
export class AdemeHttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'AdemeHttpError';
  }
}

export type AdemePage = { matches: AdemeMatch[]; total: number; truncated: boolean };

/**
 * Lit les pages d'une requête ADEME en suivant `next` (pagination par curseur de data-fair), jusqu'à `maxRows`
 * lignes. `truncated` est vrai si l'ADEME annonce plus de lignes que celles lues : la liste est alors incomplète,
 * l'appelant doit le dire à l'utilisateur.
 */
async function runAdemeQuery(
  qs: string,
  maxRows: number = MAX_ADEME_ROWS,
  options: { select?: string; keep?: (line: RawAdemeLine) => boolean } = {}
): Promise<AdemePage> {
  const first = new URL(ADEME_BASE);
  first.searchParams.set('qs', qs);
  first.searchParams.set('size', String(PAGE_SIZE));
  first.searchParams.set('select', options.select ?? SELECT_FIELDS);

  const matches: AdemeMatch[] = [];
  let read = 0;
  let total = 0;
  let url: URL | null = first;
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) {
      throw new AdemeHttpError(res.status, `ADEME ${res.status}: ${await res.text()}`);
    }
    const body = (await res.json()) as { total?: number; results: RawAdemeLine[]; next?: string };
    total = typeof body.total === 'number' ? body.total : Math.max(total, read + body.results.length);
    for (const line of body.results) {
      if (read >= maxRows) break;
      read++;
      if (!options.keep || options.keep(line)) matches.push(normalizeAdemeLine(line));
    }
    url = body.next && body.results.length > 0 && read < maxRows ? new URL(body.next) : null;
  }
  return { matches, total: Math.max(total, read), truncated: total > read };
}

function buildClauses(geoClause: string, parsed: AdemeSignature, typeBien?: TypeBien | null): string {
  const clauses = [`(${geoClause})`, readingRangeClause('conso_5_usages_par_m2_ep', parsed.consoEp)];
  if (parsed.emissionGes != null) {
    clauses.push(readingRangeClause('emission_ges_5_usages_par_m2', parsed.emissionGes));
  }
  const type = typeClause(typeBien);
  if (type) clauses.push(type);
  return clauses.join(' AND ');
}

/**
 * Filtre sur `type_batiment` (valeurs réelles : appartement, maison, immeuble) :
 *  - maison : `maison` seulement — les DPE d'immeuble entier ne sont pas des maisons ;
 *  - appartement : `appartement` ET `immeuble` — un DPE d'immeuble entier peut être celui du bon appartement (il est
 *    gardé, plafonné à « Possible » sans date confirmée : cf. lib/scoring.ts) ;
 *  - absent : aucun filtre (comportement historique).
 */
export function typeClause(typeBien?: TypeBien | null): string | null {
  if (typeBien === 'maison') return 'type_batiment:maison';
  if (typeBien === 'appartement') return '(type_batiment:appartement OR type_batiment:immeuble)';
  return null;
}

/**
 * Recherche par signature numérique (conso EP obligatoire, émission GES
 * optionnelle ; l'étage n'est JAMAIS un filtre), sur des codes postaux
 * (`code_postal_ban`) ou, en repli, des codes INSEE (`code_insee_ban`).
 * Une seule requête paginée, fenêtre de lecture [n − 0,5 ; n + 1,0[ sur
 * la conso et sur le GES (arrondi ou troncature d'affichage des annonces), sans repli de tolérance.
 * Ne filtre pas sur les étiquettes DPE/GES : elles sont calculées à partir
 * des mêmes valeurs numériques (lib/dpe-labels.ts).
 */
export async function searchDpeBySignature(
  signature: AdemeSignature,
  geo: { codesPostaux: string[] } | { codesInsee: string[] },
  options: { typeBien?: TypeBien | null; maxRows?: number } = {}
): Promise<AdemePage> {
  const parsed = ademeSignatureSchema.parse(signature);
  const field = 'codesPostaux' in geo ? 'code_postal_ban' : 'code_insee_ban';
  const values = 'codesPostaux' in geo ? geo.codesPostaux : geo.codesInsee;
  if (values.length === 0) {
    throw new Error('Le périmètre géographique ne peut pas être vide');
  }
  const geoClause = values.map((c) => `${field}:${c}`).join(' OR ');
  return runAdemeQuery(buildClauses(geoClause, parsed, options.typeBien), options.maxRows);
}

/** Contrainte de surface de la recherche, appliquée à la source aux seules lignes à recalculer (le post-filtrage fait foi). */
export function surfaceClause(surfaceMin: number | null | undefined, surfaceMax: number | null | undefined, immeublesFiltres = false): string | null {
  if (surfaceMin == null && surfaceMax == null) return null;
  const borne = (v: number | null | undefined) => (v == null ? '*' : String(Math.round(v * 1000) / 1000));
  const plage = `[${borne(surfaceMin)} TO ${borne(surfaceMax)}]`;
  // Sans surface de logement, la ligne est gardée (comme après lecture). Immeubles : gardés, sauf recherche élargie.
  return immeublesFiltres
    ? `(surface_habitable_logement:${plage} OR surface_habitable_immeuble:${plage} OR (NOT _exists_:surface_habitable_logement AND NOT _exists_:surface_habitable_immeuble))`
    : `(surface_habitable_logement:${plage} OR type_batiment:immeuble OR (NOT _exists_:surface_habitable_logement))`;
}

/**
 * Lignes qui ne sont PAS dans la fenêtre de lecture mais dont la consommation, recalculée avec un autre coefficient de
 * l'électricité, correspond à la valeur affichée (lib/energie-primaire.ts). Seulement avec les émissions de GES, qui ne
 * dépendent pas du coefficient et gardent la recherche sélective.
 */
async function searchDpeRecalcules(
  signature: AdemeSignature & { emissionGes: number },
  geo: { codesPostaux: string[] } | { codesInsee: string[] },
  options: { typeBien?: TypeBien | null; maxRows?: number; surface: string | null }
): Promise<AdemePage> {
  const field = 'codesPostaux' in geo ? 'code_postal_ban' : 'code_insee_ban';
  const values = 'codesPostaux' in geo ? geo.codesPostaux : geo.codesInsee;
  const { min, max } = fenetreRecalcul(signature.consoEp);
  const clauses = [
    `(${values.map((c) => `${field}:${c}`).join(' OR ')})`,
    `conso_5_usages_par_m2_ep:[${min} TO ${max}}`,
    readingRangeClause('emission_ges_5_usages_par_m2', signature.emissionGes),
    typeClause(options.typeBien),
    options.surface,
  ].filter(Boolean);
  return runAdemeQuery(clauses.join(' AND '), options.maxRows, {
    select: [SELECT_FIELDS, ...CHAMPS_ENERGIE].join(','),
    keep: (line) => !inReadingWindow(line.conso_5_usages_par_m2_ep, signature.consoEp) && correspondApresRecalcul(line, signature.consoEp),
  });
}

export type SearchDpeParams = {
  /** Codes postaux (5 au plus, cf. MAX_CODES_POSTAUX) ; l'ancien parcours Marseille en passe jusqu'à 16 (arrondissements). */
  codesPostaux: string[];
  consoEp: number;
  /** Facultative (V1.1) : absente, l'axe émission est simplement retiré de la requête ADEME. */
  emissionGes?: number;
  /** Case à cocher formulaire "chercher dans tout Marseille" (13001-13016) — prioritaire sur codesPostaux. */
  chercherToutMarseille?: boolean;
  /** Type de bien : maison (sans immeuble) ou appartement (immeuble gardé) ; absent = peu importe. */
  typeBien?: TypeBien | null;
  /** Contraintes annonce. surfaceMin/Max en post-filtrage (champ peu fiable
   *  selon le type de DPE côté ADEME pour un filtrage qs direct). L'étage
   *  n'est volontairement PAS un paramètre : absent ou numéroté autrement
   *  dans bien des DPE, il ne doit jamais éliminer un candidat (il sert
   *  seulement d'indicateur d'affichage, cf. lib/scoring.ts). */
  surfaceMin?: number | null;
  surfaceMax?: number | null;
  /** Plafond de lignes lues (défaut MAX_ADEME_ROWS) ; injectable pour les tests. */
  maxRows?: number;
  /** Recherche « maison » élargie à tous les types : les DPE d'immeuble sont alors filtrés sur leur surface totale. */
  immeublesFiltresParSurface?: boolean;
};

export type SearchDpeResult = {
  matches: AdemeMatch[];
  /** Lignes que l'ADEME annonce pour la requête (avant le post-filtrage surface). */
  total: number;
  /** Vrai si la liste est incomplète (plafond de lignes atteint) : à signaler à l'utilisateur. */
  truncated: boolean;
  /** Vrai si le pare-feu (403) a refusé `code_postal_ban` et que la recherche est passée par `code_insee_ban`. */
  usedInseeFallback: boolean;
};

/**
 * Point d'entrée applicatif : dérive le scope géographique (un ou plusieurs
 * codes postaux, ou les 16 arrondissements Marseille si chercherToutMarseille),
 * interroge ADEME sur la signature numérique (conso, GES — jamais l'étage),
 * puis applique la contrainte surface de la query en post-filtrage.
 *
 * Filtre principal : `code_postal_ban`. Si le pare-feu de l'ADEME le refuse (403 — il l'a fait jusqu'en 2026 pour ce seul
 * champ), repli sur `code_insee_ban` avec les communes de la table La Poste (lib/communes.ts), puis tri par
 * `code_postal_ban` pour ne garder que les codes demandés (une commune peut couvrir plusieurs codes postaux).
 */
export async function searchDpeDetailed(params: SearchDpeParams): Promise<SearchDpeResult> {
  if (!params.chercherToutMarseille && params.codesPostaux.length === 0) {
    throw new Error('codesPostaux ne peut pas être vide sans chercherToutMarseille');
  }
  const codesPostaux = params.chercherToutMarseille ? MARSEILLE_CODES_POSTAUX : params.codesPostaux;
  const signature = { consoEp: params.consoEp, emissionGes: params.emissionGes };
  const options = { typeBien: params.typeBien, maxRows: params.maxRows };

  const surface = surfaceClause(params.surfaceMin, params.surfaceMax, params.immeublesFiltresParSurface);
  const run = async (geo: { codesPostaux: string[] } | { codesInsee: string[] }): Promise<AdemePage> => {
    const directe = searchDpeBySignature(signature, geo, options);
    if (params.emissionGes == null) return directe;
    // Recalcul : un échec (hors pare-feu, qui déclenche le repli) laisse les résultats directs, et il est journalisé.
    const recalcul = searchDpeRecalcules({ consoEp: params.consoEp, emissionGes: params.emissionGes }, geo, { ...options, surface }).catch((err) => {
      if (err instanceof AdemeHttpError && err.status === 403) throw err;
      console.warn(`[lib/ademe] recalcul des consommations impossible : ${err instanceof AdemeHttpError ? `HTTP ${err.status}` : 'réseau'}`);
      return null;
    });
    const [a, b] = await Promise.all([directe, recalcul]);
    if (!b) return a;
    // Total annoncé (liste tronquée) : jamais la somme des deux lectures. Lecture directe tronquée : son total seul, comme avant.
    const total = a.truncated ? a.total : b.truncated ? b.total : a.total + b.matches.length;
    return { matches: [...a.matches, ...b.matches], total, truncated: a.truncated || b.truncated };
  };

  let page: AdemePage;
  let usedInseeFallback = false;
  try {
    page = await run({ codesPostaux });
  } catch (err) {
    if (!(err instanceof AdemeHttpError) || err.status !== 403) throw err;
    usedInseeFallback = true;
    const codesInsee = [...new Set(codesPostaux.flatMap(inseeCodesForPostalCode))];
    if (codesInsee.length === 0) throw new Error(`Code postal inconnu : ${codesPostaux.join(', ')}`);
    page = await run({ codesInsee });
    const wanted = new Set(codesPostaux);
    page = { ...page, matches: page.matches.filter((m) => m.codePostalBan == null || wanted.has(m.codePostalBan)) };
  }

  const matches = page.matches.filter((m) => {
    // Un DPE d'immeuble entier n'est pas écarté par la surface (elle n'est pas celle d'un logement) : il est gardé, non vérifié.
    if (m.surfaceHabitable != null && (m.portee !== 'immeuble' || params.immeublesFiltresParSurface)) {
      if (params.surfaceMin != null && m.surfaceHabitable < params.surfaceMin) return false;
      if (params.surfaceMax != null && m.surfaceHabitable > params.surfaceMax) return false;
    }
    return true;
  });
  return { matches, total: page.total, truncated: page.truncated, usedInseeFallback };
}

/** Variante historique : seulement les lignes (e2e, tests). */
export async function searchDpe(params: SearchDpeParams): Promise<AdemeMatch[]> {
  return (await searchDpeDetailed(params)).matches;
}

/** Durée de mise en cache de la date de fin de la base (secondes). */
export const FIN_BASE_CACHE_S = 24 * 3600;

/**
 * Date de réception la plus récente présente dans la base ADEME (« la base s'arrête au… »), mise en cache 24 h.
 * `null` si elle ne peut pas être lue : le message s'affiche alors sans date.
 */
export async function dateFinBaseAdeme(): Promise<string | null> {
  try {
    const url = new URL(ADEME_BASE.replace(/\/lines$/, '/metric_agg'));
    url.searchParams.set('metric', 'max');
    url.searchParams.set('field', 'date_reception_dpe');
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, next: { revalidate: FIN_BASE_CACHE_S }, signal: AbortSignal.timeout(3000) } as RequestInit);
    if (!res.ok) return null;
    return sanitizeAdemeDate(((await res.json()) as { metric?: unknown }).metric);
  } catch {
    return null;
  }
}
