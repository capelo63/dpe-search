import { logId, logSnippet } from './log-id';
import { estOutreMer } from './outre-mer';
import type { ReservationBdnb } from './quota';
// Voir docs/api-notes.md pour le détail des pièges (colonnes non filtrables,
// timeout sur clé d'adresse seule, nb_log vs nb_log_rnc) découverts pendant
// la vérification API.
const BDNB_BASE = 'https://api.bdnb.io/v1/bdnb/donnees/batiment_groupe_complet';
const BDNB_REL_ADRESSE = 'https://api.bdnb.io/v1/bdnb/donnees/rel_batiment_groupe_adresse';
const USER_AGENT = 'dpe-search/0.1 (+contact: contact@whereislebien.fr)';

export type BdnbEnrichment = {
  batimentGroupeId: string;
  libelleAdresse: string | null;
  hauteurMoyenne: number | null;
  anneeConstruction: number | null;
  nbLog: number | null;
  nbLogRnc: number | null;
  /** nbLogRnc (registre copropriétés) si dispo, sinon repli sur nbLog
   *  (estimation géométrique BDNB, sous-compte les immeubles anciens
   *  subdivisés — validé sur cas réel, voir scripts/e2e-test.ts). */
  nbLots: number | null;
  nbNiveau: number | null;
  surfaceEmpriseSol: number | null;
  dpeBatiment: string | null;
};

export type RawBdnbLine = {
  usage_principal_bdnb_open?: string | null;
  batiment_groupe_id: string;
  libelle_adr_principale_ban: string | null;
  hauteur_mean: number | null;
  annee_construction: number | null;
  nb_log: number | null;
  nb_log_rnc: number | null;
  nb_niveau: number | null;
  surface_emprise_sol: number | null;
  classe_bilan_dpe: string | null;
};

// Plus haut que la plus haute tour d'habitation de Marseille : au-delà, on
// considère qu'il s'agit d'une extraction géométrique BDNB corrompue plutôt
// qu'un vrai bâtiment (observé en prod : nb_niveau=64.4 sur un candidat).
const MAX_PLAUSIBLE_NB_NIVEAU = 20;

function roundOrNull(value: number | null): number | null {
  return value == null ? null : Math.round(value);
}

/**
 * BDNB renvoie parfois nb_log / nb_log_rnc / nb_niveau en décimal (ex.
 * nb_log_rnc=19.05, nb_niveau=3.0) — arrondi systématique avant tout usage
 * (colonnes Supabase entières, scoring). nb_niveau subit en plus un
 * sanity-check : au-delà de MAX_PLAUSIBLE_NB_NIVEAU c'est très probablement
 * une valeur corrompue (ex. 64.4 observé en prod), pas un vrai gratte-ciel
 * marseillais — on la neutralise en `null` plutôt que de polluer le scoring.
 */
export function normalizeBdnbLine(line: RawBdnbLine): BdnbEnrichment {
  const nbLog = roundOrNull(line.nb_log);
  const nbLogRnc = roundOrNull(line.nb_log_rnc);
  let nbNiveau = roundOrNull(line.nb_niveau);

  if (nbNiveau != null && nbNiveau > MAX_PLAUSIBLE_NB_NIVEAU) {
    console.warn(
      `[lib/bdnb] nb_niveau=${nbNiveau} rejeté pour ${logId(line.batiment_groupe_id)} ` +
        `(> ${MAX_PLAUSIBLE_NB_NIVEAU}, probable extraction géométrique BDNB corrompue) — remplacé par null.`
    );
    nbNiveau = null;
  }

  return {
    batimentGroupeId: line.batiment_groupe_id,
    libelleAdresse: line.libelle_adr_principale_ban,
    hauteurMoyenne: line.hauteur_mean,
    anneeConstruction: roundOrNull(line.annee_construction),
    nbLog,
    nbLogRnc,
    nbLots: nbLogRnc ?? nbLog,
    nbNiveau,
    surfaceEmpriseSol: line.surface_emprise_sol,
    dpeBatiment: line.classe_bilan_dpe,
  };
}

/**
 * Code INSEE de la commune d'une adresse = préfixe de `identifiant_ban` (« 33281_1530_00009 » → « 33281 »). C'est le
 * `code_commune_insee` que la BDNB attend, y compris pour Paris, Lyon et Marseille (codes d'arrondissement : 75115,
 * 69383, 13204). Plus fiable que de le déduire du code postal (un code postal couvre parfois plusieurs communes) ;
 * vérifié sans écart sur 55 000 lignes ADEME réelles. `null` si la clé n'a pas ce format.
 */
export function inseeFromIdentifiantBan(identifiantBan: string | null): string | null {
  if (identifiantBan == null) return null;
  const prefix = identifiantBan.split('_')[0];
  return /^(\d{5}|2[AB]\d{3})$/.test(prefix) ? prefix : null;
}

const isResidential = (r: RawBdnbLine) => /^résidentiel/i.test(r.usage_principal_bdnb_open ?? '');
const isIndividual = (r: RawBdnbLine) => /individuel/i.test(r.usage_principal_bdnb_open ?? '');

/**
 * Choisit le bâtiment quand la BDNB en renvoie plusieurs pour une même adresse (maison + garage, annexes : ~25 % des
 * adresses de maisons mesurées). Pour une maison : le bâtiment « Résidentiel individuel », sinon un bâtiment
 * résidentiel, sinon celui qui a le plus d'emprise au sol — jamais une annexe sans usage. Sans type de bien : le
 * premier bâtiment résidentiel, sinon le premier (comportement historique).
 */
export function pickBuilding(rows: RawBdnbLine[], typeBien?: 'maison' | 'appartement' | null): RawBdnbLine | null {
  if (rows.length === 0) return null;
  if (rows.length === 1) return rows[0];
  const byEmprise = (list: RawBdnbLine[]) => [...list].sort((a, b) => (b.surface_emprise_sol ?? 0) - (a.surface_emprise_sol ?? 0))[0];
  const residential = rows.filter(isResidential);
  if (typeBien === 'maison') {
    const individual = residential.filter(isIndividual);
    if (individual.length > 0) return byEmprise(individual);
    if (residential.length > 0) return byEmprise(residential);
    return byEmprise(rows);
  }
  return residential[0] ?? rows[0];
}

/** Erreur HTTP de l'API BDNB (le statut permet de reconnaître le plafond 429). */
export class BdnbHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** Délai demandé par l'API (en-tête Retry-After), en ms ; `null` si absent. */
    public readonly retryAfterMs: number | null = null
  ) {
    super(message);
    this.name = 'BdnbHttpError';
  }
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

/**
 * Enrichit UN candidat ADEME (cas « Voir le bâtiment ») : lot d'une seule clé de enrichBatch. `codeInsee` n'est plus
 * envoyé (l'ancienne requête sur la vue large l'exigeait pour éviter un timeout) : il reste dans la clé de cache et de plan.
 * Une réponse en erreur lève BdnbHttpError (jamais « aucun bâtiment »).
 */
export async function enrichBuilding(
  _codeInsee: string,
  identifiantBan: string,
  typeBien?: 'maison' | 'appartement' | null,
  /** Heure (ms) au-delà de laquelle aucune requête ne doit encore tourner : garde l'appel sous le maxDuration de la route. */
  hardDeadline?: number,
  onRequest?: () => void
): Promise<BdnbEnrichment | null> {
  const found = await enrichBatch([identifiantBan], typeBien, hardDeadline, onRequest);
  return found.get(identifiantBan) ?? null;
}

/** L'API BDNB plafonne chaque réponse à 10 lignes (en-tête `x-max-items-per-call: 10`) ; `limit` et `Range` sont ignorés. */
export const BDNB_PAGE_SIZE = 10;
/** Pages lues au plus par requête groupée (garde-fou contre une boucle ; 10 pages = 100 lignes pour au plus ~8 clés). */
const BDNB_MAX_PAGES = 10;
/** Clés d'adresse par lot (voir docs/api-notes.md « Regroupement des clés »). */
export const BDNB_BATCH_SIZE = 5;

/**
 * Plafond mensuel global de requêtes BDNB atteint (ou compteur illisible : on ferme). Aucune requête n'est envoyée ;
 * ce n'est PAS une erreur HTTP de la BDNB.
 */
export class BdnbQuotaError extends Error {
  constructor(
    public readonly raison: 'plafond' | 'illisible',
    public readonly renouvellement: string | null
  ) {
    super(`BDNB : requête non envoyée (${raison === 'plafond' ? 'plafond mensuel atteint' : 'compteur illisible'})`);
    this.name = 'BdnbQuotaError';
  }
}

type BdnbReserver = () => Promise<ReservationBdnb>;
// Chargé à la demande : ce module est aussi importé côté navigateur (helpers purs), le compteur reste côté serveur.
const reserverParDefaut: BdnbReserver = async () => (await import('./quota')).reserverRequeteBdnb();
let reserveBdnbRequest: BdnbReserver = reserverParDefaut;
/** Pour les tests unitaires seulement : remplace la réservation (null : rétablit celle de lib/quota.ts). */
export function setBdnbReserver(fn: BdnbReserver | null): void {
  reserveBdnbRequest = fn ?? reserverParDefaut;
}

/** Lit toutes les pages (10 lignes) d'une requête triée : on s'arrête à la première page incomplète. */
async function getAllPages<T>(url: URL, hardDeadline?: number, onRequest?: () => void): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < BDNB_MAX_PAGES; page++) {
    if (page > 0) url.searchParams.set('offset', String(page * BDNB_PAGE_SIZE));
    // Chaque requête HTTP (page, relance 57014 comprises) est réservée sur le plafond mensuel GLOBAL avant d'être envoyée.
    const reservation = await reserveBdnbRequest();
    if (!reservation.ok) throw new BdnbQuotaError(reservation.raison, reservation.renouvellement);
    onRequest?.();
    const body = (await getJson(url, hardDeadline)) as T[];
    const list = Array.isArray(body) ? body : [];
    rows.push(...list);
    if (list.length < BDNB_PAGE_SIZE) return rows;
  }
  throw new BdnbHttpError(0, `BDNB : plus de ${BDNB_MAX_PAGES * BDNB_PAGE_SIZE} lignes pour un lot, lecture interrompue`);
}

/**
 * Bâtiments d'un LOT de clés d'adresse, en 2 requêtes (chacune paginée si elle dépasse 10 lignes) :
 *  1. table de liaison : `cle_interop_adr=in.(clés)` → identifiants de bâtiment par clé ;
 *  2. données : `batiment_groupe_id=in.(ids)` en gardant `cle_interop_adr_principale_ban=in.(clés)` (une adresse
 *     rattachée à un bâtiment dont elle n'est pas l'adresse principale n'en donne pas les données).
 * Renvoie une entrée par clé (`null` = aucun bâtiment). Une erreur HTTP lève BdnbHttpError : tout le lot est en échec.
 */
export async function enrichBatch(
  identifiantsBan: string[],
  typeBien?: 'maison' | 'appartement' | null,
  hardDeadline?: number,
  onRequest?: () => void
): Promise<Map<string, BdnbEnrichment | null>> {
  const keys = [...new Set(identifiantsBan)];
  const result = new Map<string, BdnbEnrichment | null>(keys.map((k) => [k, null]));
  if (keys.length === 0) return result;
  const inKeys = `in.(${keys.join(',')})`;

  const rel = new URL(BDNB_REL_ADRESSE);
  rel.searchParams.set('cle_interop_adr', inKeys);
  rel.searchParams.set('select', 'cle_interop_adr,batiment_groupe_id');
  rel.searchParams.set('order', 'cle_interop_adr,batiment_groupe_id'); // tri stable : sans lui, la pagination peut sauter ou répéter des lignes
  const links = await getAllPages<{ cle_interop_adr: string; batiment_groupe_id: string }>(rel, hardDeadline, onRequest);
  const ids = [...new Set(links.map((l) => l.batiment_groupe_id).filter(Boolean))];
  if (ids.length === 0) return result;

  const url = new URL(BDNB_BASE);
  url.searchParams.set('batiment_groupe_id', `in.(${ids.join(',')})`);
  url.searchParams.set('cle_interop_adr_principale_ban', inKeys);
  url.searchParams.set('select', `${BDNB_SELECT},cle_interop_adr_principale_ban`);
  url.searchParams.set('order', 'batiment_groupe_id');
  const rows = await getAllPages<RawBdnbLine & { cle_interop_adr_principale_ban?: string }>(url, hardDeadline, onRequest);
  const byKey = new Map<string, RawBdnbLine[]>();
  for (const r of rows) {
    const k = r.cle_interop_adr_principale_ban;
    if (!k || !result.has(k)) continue;
    const list = byKey.get(k) ?? [];
    if (!list.some((x) => x.batiment_groupe_id === r.batiment_groupe_id)) list.push(r);
    byKey.set(k, list);
  }
  for (const [k, list] of byKey) {
    const picked = pickBuilding(list, typeBien);
    result.set(k, picked ? normalizeBdnbLine(picked) : null);
  }
  return result;
}

/** Champs réellement utilisés (normalizeBdnbLine, pickBuilding). */
const BDNB_SELECT =
  'batiment_groupe_id,libelle_adr_principale_ban,hauteur_mean,annee_construction,nb_log,nb_log_rnc,nb_niveau,surface_emprise_sol,classe_bilan_dpe,usage_principal_bdnb_open';

async function getJson(url: URL, hardDeadline?: number): Promise<unknown> {
  // Délai maximal : la BDNB coupe ses requêtes lentes à ~10 s (« statement timeout ») ; au-delà, on abandonne cette clé.
  const timeout = hardDeadline == null ? BDNB_REQUEST_TIMEOUT_MS : Math.min(BDNB_REQUEST_TIMEOUT_MS, Math.max(500, hardDeadline - Date.now()));
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(timeout) });
  if (!res.ok) {
    throw new BdnbHttpError(res.status, `BDNB ${res.status}: ${await res.text()}`, parseRetryAfter(res.headers.get('retry-after')));
  }
  return res.json();
}

/**
 * « 500 / 57014 : canceling statement due to statement timeout » : la base de la BDNB a coupé la requête (charge ponctuelle).
 * Temporaire : un nouvel essai court a de bonnes chances d'aboutir (contrairement à un 4xx).
 */
export function isStatementTimeout(err: unknown): boolean {
  return err instanceof BdnbHttpError && err.status === 500 && /57014/.test(err.message);
}

const BDNB_REQUEST_TIMEOUT_MS = 15_000;

export type EnrichmentTarget = { codeInsee: string; identifiantBan: string | null };

// Plafond d'appels BDNB par clic. Le quota de l'offre Open est limité
// (120 req/min, et un plafond mensuel observé : « 10000 requests per 1
// months »). Aucun appel n'est automatique : l'appelant
// (app/api/queries/[id]/enrich/route.ts) n'enrichit que sur clic de
// l'utilisateur ; ce plafond reste une garde de sécurité.
export const BDNB_ENRICHMENT_LIMIT = 25;

// Cache mémoire par clé de bâtiment (best effort : propre à l'instance
// serveur, perdu au redémarrage). Les absences (aucun bâtiment apparié) sont
// aussi mises en cache ; jamais les erreurs, pour réessayer plus tard.
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 5000;
const cache = new Map<string, { at: number; value: BdnbEnrichment | null }>();

export function clearBdnbCache(): void {
  cache.clear();
}

/**
 * Une clé BAN de bâtiment a un numéro de voie : `13201_9601_00017`
 * (commune_voie_numéro). Une clé à deux parties (`13204_3495`) désigne une
 * rue entière (adresse géocodée au niveau de la voie) : elle ne peut pas
 * correspondre à une clé de bâtiment BDNB, inutile d'interroger l'API.
 */
export function hasHouseNumber(identifiantBan: string | null): identifiantBan is string {
  return identifiantBan != null && identifiantBan.split('_').length >= 3;
}

/** Résultat par clé : trouvé, absent de la BDNB (réponse vide, authentique) ou ÉCHEC (jamais confondu avec « absent »). */
export type BdnbOutcome =
  | { status: 'found'; value: BdnbEnrichment }
  | { status: 'absent' }
  /** Refus définitif de l'API (4xx autre que 408 et 429) : pas de bâtiment pour cette clé, mais rien n'est enregistré ni mis en cache. */
  | { status: 'rejected'; httpStatus: number; message: string }
  | { status: 'failed'; rateLimited: boolean; message: string }
  /** Commune d'outre-mer : la BDNB n'y couvre aucun bâtiment, elle n'est pas interrogée (ni cache, ni requête, ni compteur). Rien n'est enregistré. */
  | { status: 'unavailable' };

/** 4xx autre que 408 (délai) et 429 (limite) : la requête n'aboutira pas en la rejouant, ce n'est pas une panne. */
export const isDefinitiveRejection = (status: number): boolean => status >= 400 && status < 500 && status !== 408 && status !== 429;

export type EnrichOptions = {
  /** Attente entre deux essais après un 429 (injectable pour les tests). */
  sleep?: (ms: number) => Promise<void>;
  /** Attente de base après un 429 sans Retry-After ; multipliée par le numéro d'essai. */
  retryDelayMs?: number;
  /** Nombre de nouveaux essais après un 429 (défaut 2). */
  maxRetries?: number;
  /** Lots simultanés (défaut 5). */
  concurrency?: number;
  /** Clés d'adresse par lot de requêtes (défaut BDNB_BATCH_SIZE). */
  batchSize?: number;
  /** Clés distinctes au plus (défaut BDNB_ENRICHMENT_LIMIT). */
  limit?: number;
  /** Type de bien de la recherche : pour une maison, choisit le bâtiment résidentiel individuel (cf. pickBuilding). */
  typeBien?: 'maison' | 'appartement' | null;
  /**
   * Budget de temps de l'appel (défaut BDNB_BUDGET_MS) : passé ce délai, plus aucune requête n'est lancée ; les clés
   * restantes sont « échec » (jamais enregistrées : un nouveau clic les reprend). Garde l'appel sous le maxDuration de la route.
   */
  budgetMs?: number;
};

/** Budget de temps d'un enrichissement : les requêtes lentes (timeout BDNB ~10 s) ne doivent pas dépasser le maxDuration (60 s) de la route. */
export const BDNB_BUDGET_MS = 40_000;

const RETRY_MAX_WAIT_MS = 5000;
/** Marge après BDNB_BUDGET_MS pour la dernière requête en cours : 40 s + 10 s < maxDuration (60 s). */
const HARD_DEADLINE_MARGIN_MS = 10_000;
/** Nouveaux essais après un 500/57014 de la BDNB (en plus du premier appel), dans le budget BDNB_BUDGET_MS. */
const STATEMENT_TIMEOUT_RETRIES = 2;
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const envRetryDelay = () => {
  const v = Number(process.env.BDNB_RETRY_DELAY_MS);
  return Number.isFinite(v) && v >= 0 && process.env.BDNB_RETRY_DELAY_MS !== undefined && process.env.BDNB_RETRY_DELAY_MS !== '' ? v : 1500;
};

export const targetKey = (t: { codeInsee: string; identifiantBan: string | null }) => `${t.codeInsee}|${t.identifiantBan}`;

/**
 * Enrichit les clés demandées, en minimisant les appels :
 *  - aucune requête pour une clé sans numéro de voie (cf. hasHouseNumber) ;
 *  - clés dédoublonnées, regroupées en lots de BDNB_BATCH_SIZE : 2 requêtes par lot (cf. enrichBatch), lots en parallèle ;
 *  - cache mémoire par clé (24 h), absences comprises, JAMAIS les erreurs ;
 *  - au plus `limit` clés distinctes par appel.
 * Un 429 (quota ou débit) est reconnu : nouvel essai espacé (Retry-After si fourni, plafonné à 5 s, sinon délai
 * croissant), puis, si le plafond persiste, arrêt des requêtes restantes (on n'insiste pas) : ces clés sont
 * « échec / limite atteinte ». Les autres erreurs (504, timeout) sont des échecs isolés, sans nouvel essai.
 * Un échec n'est JAMAIS rendu comme « aucun bâtiment » : l'appelant ne doit rien enregistrer pour lui.
 */
export async function enrichBuildingsDetailed(
  targets: EnrichmentTarget[],
  opts: EnrichOptions = {}
): Promise<{ outcomes: Map<string, BdnbOutcome>; requests: number; rateLimited: boolean; plafondGlobal: { renouvellement: string | null } | null }> {
  const sleep = opts.sleep ?? defaultSleep;
  const baseDelay = opts.retryDelayMs ?? envRetryDelay();
  const maxRetries = opts.maxRetries ?? 2;
  const concurrency = Math.max(1, opts.concurrency ?? 5);
  const limit = opts.limit ?? BDNB_ENRICHMENT_LIMIT;
  const outcomes = new Map<string, BdnbOutcome>();
  const state = { requests: 0, rateLimited: false, plafondGlobal: null as { renouvellement: string | null } | null };
  const now = Date.now();
  const deadline = now + (opts.budgetMs ?? BDNB_BUDGET_MS);
  const typeBien = opts.typeBien ?? null;
  // Le choix du bâtiment dépend du type de bien : une maison ne partage pas le cache d'un appartement à la même adresse.
  const cacheKey = (key: string) => (typeBien === 'maison' ? `${key}|maison` : key);

  const todo: { key: string; codeInsee: string; identifiantBan: string }[] = [];
  const seen = new Set<string>();
  for (const t of targets) {
    if (!hasHouseNumber(t.identifiantBan)) continue;
    const key = targetKey(t);
    if (seen.has(key)) continue;
    // Outre-mer : jamais d'appel BDNB (aucun bâtiment, aucun compteur consommé), même si l'appelant n'a pas filtré.
    if (estOutreMer(t.codeInsee)) {
      seen.add(key);
      outcomes.set(key, { status: 'unavailable' });
      continue;
    }
    if (seen.size >= limit) continue;
    seen.add(key);
    const hit = cache.get(cacheKey(key));
    if (hit && now - hit.at < CACHE_TTL_MS) {
      outcomes.set(key, hit.value ? { status: 'found', value: hit.value } : { status: 'absent' });
      continue;
    }
    todo.push({ key, codeInsee: t.codeInsee, identifiantBan: t.identifiantBan });
  }

  type Item = { key: string; codeInsee: string; identifiantBan: string };
  const batchSize = Math.max(1, opts.batchSize ?? BDNB_BATCH_SIZE);
  const batches: Item[][] = [];
  for (let i = 0; i < todo.length; i += batchSize) batches.push(todo.slice(i, i + batchSize));

  const failAll = (items: Item[], o: BdnbOutcome) => {
    for (const it of items) outcomes.set(it.key, o);
  };

  // Un lot = 2 requêtes (plus les pages au-delà de 10 lignes). Les essais (429, 57014) portent sur le LOT ; un lot en
  // échec n'empêche pas les autres : ses clés seules sont « échec » (« réessaie »), jamais « absent ».
  const lookupBatch = async (items: Item[]): Promise<void> => {
    const bans = items.map((i) => i.identifiantBan);
    const label = `${items.length} clé(s) dont ${logId(bans[0])}`;
    if (state.plafondGlobal) {
      failAll(items, { status: 'failed', rateLimited: false, message: 'BDNB : plafond mensuel atteint, requête non envoyée' });
      return;
    }
    if (state.rateLimited) {
      failAll(items, { status: 'failed', rateLimited: true, message: 'BDNB 429 : limite atteinte, requête non envoyée' });
      return;
    }
    for (let attempt = 0; ; attempt++) {
      if (Date.now() > deadline) {
        failAll(items, { status: 'failed', rateLimited: false, message: 'BDNB : délai de la recherche dépassé, requête non envoyée' });
        return;
      }
      try {
        const found = await enrichBatch(bans, typeBien, deadline + HARD_DEADLINE_MARGIN_MS, () => {
          state.requests += 1;
        });
        if (cache.size + items.length >= CACHE_MAX_ENTRIES) cache.clear();
        for (const it of items) {
          const value = found.get(it.identifiantBan) ?? null;
          cache.set(cacheKey(it.key), { at: Date.now(), value });
          outcomes.set(it.key, value ? { status: 'found', value } : { status: 'absent' });
        }
        return;
      } catch (err) {
        const e = err as Error;
        if (err instanceof BdnbQuotaError) {
          // Plafond global (ou compteur illisible) : on n'insiste pas, les clés restantes ne sont pas demandées.
          state.plafondGlobal = { renouvellement: err.renouvellement };
          failAll(items, { status: 'failed', rateLimited: false, message: e.message });
          return;
        }
        if (err instanceof BdnbHttpError && err.status === 429) {
          if (attempt < maxRetries && !state.rateLimited) {
            await sleep(Math.min(err.retryAfterMs ?? baseDelay * (attempt + 1), RETRY_MAX_WAIT_MS));
            continue;
          }
          state.rateLimited = true;
          console.warn(`[lib/bdnb] 429 persistant pour ${label} après ${attempt + 1} essai(s) : arrêt des requêtes restantes`);
          failAll(items, { status: 'failed', rateLimited: true, message: e.message });
          return;
        }
        if (err instanceof BdnbHttpError && isDefinitiveRejection(err.status)) {
          if (items.length > 1) {
            // Une clé du lot est peut-être la cause : on les reprend une à une pour ne pas condamner les autres.
            console.warn(`[lib/bdnb] lot refusé (HTTP ${err.status}) pour ${label} : reprise clé par clé`);
            for (const it of items) await lookupBatch([it]);
            return;
          }
          console.warn(`[lib/bdnb] clé refusée (HTTP ${err.status}) pour la clé ${logId(bans[0])} : traitée comme « pas de données »`);
          failAll(items, { status: 'rejected', httpStatus: err.status, message: e.message });
          return;
        }
        if (isStatementTimeout(err) && attempt < STATEMENT_TIMEOUT_RETRIES) {
          const wait = Math.min(Math.max(baseDelay, 1000), 2000); // attente courte : 1 à 2 s
          if (Date.now() + wait < deadline) {
            console.warn(`[lib/bdnb] statement timeout (57014) pour ${label} : nouvel essai ${attempt + 1}/${STATEMENT_TIMEOUT_RETRIES} dans ${wait} ms`);
            await sleep(wait);
            continue;
          }
        }
        console.warn(`[lib/bdnb] enrichissement échoué pour ${label} : ${logSnippet(e.message)}`);
        failAll(items, { status: 'failed', rateLimited: false, message: e.message });
        return;
      }
    }
  };

  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      const items = batches[next++];
      await lookupBatch(items);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, worker));
  return { outcomes, requests: state.requests, rateLimited: state.rateLimited, plafondGlobal: state.plafondGlobal };
}

/**
 * Variante tableau (un enrichissement par cible, `null` si non enrichi OU en échec ; `stats.failed` compte les échecs).
 * Les appelants qui doivent distinguer « absent » d'« échec » utilisent enrichBuildingsDetailed.
 */
export async function enrichBuildings(
  targets: EnrichmentTarget[],
  stats?: { failed: number },
  opts?: EnrichOptions
): Promise<(BdnbEnrichment | null)[]> {
  const { outcomes } = await enrichBuildingsDetailed(targets, opts);
  if (stats) for (const o of outcomes.values()) if (o.status === 'failed') stats.failed += 1;
  return targets.map((t) => {
    if (!hasHouseNumber(t.identifiantBan)) return null;
    const o = outcomes.get(targetKey(t));
    return o?.status === 'found' ? o.value : null;
  });
}
