// Voir docs/api-notes.md pour le détail des pièges (colonnes non filtrables,
// timeout sur clé d'adresse seule, nb_log vs nb_log_rnc) découverts pendant
// la vérification API.
const BDNB_BASE = 'https://api.bdnb.io/v1/bdnb/donnees/batiment_groupe_complet';
const USER_AGENT = 'dpe-search/0.1 (+contact: cyril@hugon.link)';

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
      `[lib/bdnb] nb_niveau=${nbNiveau} rejeté pour ${line.batiment_groupe_id} ` +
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
 * Enrichit un candidat ADEME via la jointure identifiant_ban (ADEME) <->
 * cle_interop_adr_principale_ban (BDNB). codeInsee doit toujours être fourni
 * en plus de la clé d'adresse : filtrer sur cle_interop_adr_principale_ban
 * seul cause un timeout 500 (colonne non indexée seule sur cette vue large).
 */
export async function enrichBuilding(
  codeInsee: string,
  identifiantBan: string
): Promise<BdnbEnrichment | null> {
  const url = new URL(BDNB_BASE);
  url.searchParams.set('code_commune_insee', `eq.${codeInsee}`);
  url.searchParams.set('cle_interop_adr_principale_ban', `eq.${identifiantBan}`);
  url.searchParams.set(
    'select',
    'batiment_groupe_id,libelle_adr_principale_ban,hauteur_mean,annee_construction,nb_log,nb_log_rnc,nb_niveau,surface_emprise_sol,classe_bilan_dpe'
  );

  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) {
    throw new Error(`BDNB ${res.status}: ${await res.text()}`);
  }
  const body = (await res.json()) as RawBdnbLine[];
  return body[0] ? normalizeBdnbLine(body[0]) : null;
}

export type EnrichmentTarget = { codeInsee: string; identifiantBan: string | null };

// Plafond d'appels BDNB par recherche. Le quota de l'offre Open est limité
// (120 req/min, et un plafond mensuel observé : « 10000 requests per 1
// months »). L'appelant (app/api/queries/route.ts) n'enrichit que les
// candidats les plus pertinents ; ce plafond reste une garde de sécurité.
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

/**
 * Enrichit les candidats via BDNB, en minimisant les appels :
 *  - aucune requête pour une clé sans numéro de voie (cf. hasHouseNumber) ;
 *  - une seule requête par clé de bâtiment, même si plusieurs candidats la
 *    partagent (ex. deux DPE du même logement) ;
 *  - cache mémoire par clé (24 h), absences comprises ;
 *  - au plus BDNB_ENRICHMENT_LIMIT clés distinctes par appel.
 * Chaque requête est isolée : un échec (timeout BDNB, quota) retombe à
 * `null` pour cette clé seulement, sans faire perdre les autres (ni lever
 * d'erreur : la recherche aboutit, les critères BDNB restent « non vérifiés »),
 * et incrémente `stats.failed` si fourni. Retourne un
 * enrichissement par candidat, même ordre, `null` si non enrichi.
 */
export async function enrichBuildings(
  targets: EnrichmentTarget[],
  stats?: { failed: number }
): Promise<(BdnbEnrichment | null)[]> {
  const results: (BdnbEnrichment | null)[] = new Array(targets.length).fill(null);
  const now = Date.now();

  const pending = new Map<string, Promise<BdnbEnrichment | null>>();
  const keyOf = (t: EnrichmentTarget) => `${t.codeInsee}|${t.identifiantBan}`;

  for (const t of targets) {
    if (!hasHouseNumber(t.identifiantBan)) continue;
    const key = keyOf(t);
    if (pending.has(key)) continue;

    const hit = cache.get(key);
    if (hit && now - hit.at < CACHE_TTL_MS) {
      pending.set(key, Promise.resolve(hit.value));
      continue;
    }
    if (pending.size >= BDNB_ENRICHMENT_LIMIT) continue;

    pending.set(
      key,
      enrichBuilding(t.codeInsee, t.identifiantBan)
        .then((value) => {
          if (cache.size >= CACHE_MAX_ENTRIES) cache.clear();
          cache.set(key, { at: Date.now(), value });
          return value;
        })
        .catch((err: Error) => {
          if (stats) stats.failed += 1;
          console.warn(`[lib/bdnb] enrichissement échoué pour identifiant_ban=${t.identifiantBan} : ${err.message}`);
          return null;
        })
    );
  }

  const resolved = new Map<string, BdnbEnrichment | null>();
  await Promise.all(
    Array.from(pending.entries()).map(async ([key, promise]) => {
      resolved.set(key, await promise);
    })
  );

  targets.forEach((t, i) => {
    if (hasHouseNumber(t.identifiantBan)) results[i] = resolved.get(keyOf(t)) ?? null;
  });
  return results;
}
