import { z } from 'zod';
import { cpToInsee, MARSEILLE_CODES_POSTAUX } from './marseille';
import { readingRangeClause } from './reading-window';

// Voir docs/api-notes.md pour le détail des pièges (WAF, champ de filtre
// retenu, taille de page) découverts pendant la vérification API.
const ADEME_BASE = 'https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines';
const USER_AGENT = 'dpe-search/0.1 (+contact: cyril@hugon.link)';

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
].join(',');

export type RawAdemeLine = {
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
};

// Plus grand qu'aucun logement individuel plausible à Marseille : au-delà,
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
      `[lib/ademe] surface_habitable=${value} rejetée pour ${numeroDpe} ` +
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
  const lat = latStr ? Number(latStr) : NaN;
  const lon = lonStr ? Number(lonStr) : NaN;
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
    latitude: Number.isFinite(lat) ? lat : null,
    longitude: Number.isFinite(lon) ? lon : null,
  };
}

async function runAdemeQuery(qs: string): Promise<AdemeMatch[]> {
  const url = new URL(ADEME_BASE);
  url.searchParams.set('qs', qs);
  // Le repli tolérance (ci-dessous) peut remonter des centaines de lignes
  // sur "tout Marseille" — 2000 laisse de la marge par rapport aux ~1300
  // observés en vérification ; ADEME accepte des size bien plus grands sans
  // broncher (testé jusqu'à 5000).
  url.searchParams.set('size', '2000');
  url.searchParams.set('select', SELECT_FIELDS);

  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) {
    throw new Error(`ADEME ${res.status}: ${await res.text()}`);
  }
  const body = (await res.json()) as { results: RawAdemeLine[] };
  return body.results.map(normalizeAdemeLine);
}

function buildClauses(inseeClause: string, parsed: AdemeSignature): string {
  const clauses = [`(${inseeClause})`, readingRangeClause('conso_5_usages_par_m2_ep', parsed.consoEp)];
  if (parsed.emissionGes != null) {
    clauses.push(readingRangeClause('emission_ges_5_usages_par_m2', parsed.emissionGes));
  }
  return clauses.join(' AND ');
}

/**
 * Recherche par signature numérique (conso EP obligatoire, émission GES
 * optionnelle ; l'étage n'est JAMAIS un filtre), sur un ensemble de codes
 * INSEE arrondissement donné. Une seule requête, fenêtre de lecture [n − 0,5 ; n + 1,0[ sur
 * la conso et sur le GES (arrondi ou troncature d'affichage des annonces), sans repli.
 * Ne filtre pas sur les étiquettes DPE/GES : elles sont calculées à partir
 * des mêmes valeurs numériques (lib/dpe-labels.ts).
 */
export async function searchDpeBySignature(
  signature: AdemeSignature,
  codesInsee: string[]
): Promise<AdemeMatch[]> {
  const parsed = ademeSignatureSchema.parse(signature);
  if (codesInsee.length === 0) {
    throw new Error('codesInsee ne peut pas être vide');
  }

  // code_insee_ban est le champ de filtre retenu : code_postal_ban est bloqué
  // par le WAF ademe (403 systématique), code_postal_brut est une saisie
  // diagnostiqueur peu fiable qui fait perdre ~1-2% de lignes légitimes en
  // bordure d'arrondissement. Voir docs/api-notes.md.
  const inseeClause = codesInsee.map((c) => `code_insee_ban:${c}`).join(' OR ');
  return runAdemeQuery(buildClauses(inseeClause, parsed));
}

export type SearchDpeParams = {
  /** Un ou plusieurs arrondissements (13001-13016) — searchDpeBySignature
   *  accepte déjà une liste de codes INSEE, simplement dérivée ici de un ou
   *  plusieurs codes postaux plutôt que d'un seul. */
  codesPostaux: string[];
  consoEp: number;
  /** Facultative (V1.1) : absente, l'axe émission est simplement retiré de la requête ADEME. */
  emissionGes?: number;
  /** Case à cocher formulaire "chercher dans tout Marseille" (13001-13016) — prioritaire sur codesPostaux. */
  chercherToutMarseille?: boolean;
  /** Contraintes annonce. surfaceMin/Max en post-filtrage (champ peu fiable
   *  selon le type de DPE côté ADEME pour un filtrage qs direct). L'étage
   *  n'est volontairement PAS un paramètre : absent ou numéroté autrement
   *  dans bien des DPE, il ne doit jamais éliminer un candidat (il sert
   *  seulement d'indicateur d'affichage, cf. lib/scoring.ts). */
  surfaceMin?: number | null;
  surfaceMax?: number | null;
};

/**
 * Point d'entrée applicatif : dérive le scope géographique (un ou plusieurs
 * codes postaux, ou les 16 arrondissements Marseille si chercherToutMarseille),
 * interroge ADEME sur la signature numérique (conso, GES — jamais l'étage),
 * puis applique la contrainte surface de la query en
 * post-filtrage.
 */
export async function searchDpe(params: SearchDpeParams): Promise<AdemeMatch[]> {
  if (!params.chercherToutMarseille && params.codesPostaux.length === 0) {
    throw new Error('codesPostaux ne peut pas être vide sans chercherToutMarseille');
  }
  const codesInsee = params.chercherToutMarseille
    ? MARSEILLE_CODES_POSTAUX.map(cpToInsee)
    : params.codesPostaux.map(cpToInsee);

  const matches = await searchDpeBySignature(
    {
      consoEp: params.consoEp,
      emissionGes: params.emissionGes,
    },
    codesInsee
  );

  return matches.filter((m) => {
    // Un DPE d'immeuble entier n'est pas écarté par la surface (elle n'est pas celle d'un logement) : il est gardé, non vérifié.
    if (m.surfaceHabitable != null && m.portee !== 'immeuble') {
      if (params.surfaceMin != null && m.surfaceHabitable < params.surfaceMin) return false;
      if (params.surfaceMax != null && m.surfaceHabitable > params.surfaceMax) return false;
    }
    return true;
  });
}
