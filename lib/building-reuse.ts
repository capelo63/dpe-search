import type { SupabaseClient } from '@supabase/supabase-js';
import { logSnippet } from './log-id';

/**
 * Réutilisation des données de bâtiment (BDNB) déjà obtenues par le MÊME utilisateur dans ses recherches précédentes
 * (« Modifier la recherche » ne doit pas faire perdre ce qui a déjà été demandé). Aucune migration, aucun appel BDNB :
 * on relit les candidats existants (`dpe_candidate`), que la RLS du propriétaire limite déjà à ses propres recherches
 * (policy `dpe_candidate_select_own`, cf. supabase/migrations/20261130_rls_strict.sql).
 *
 * Règles :
 *  - même bâtiment = même `identifiant_ban` (la clé BAN commence par le code INSEE : même commune + même adresse) ;
 *  - seulement les lignes datées (`bdnb_enriched_at`) de moins de 30 jours ; « absent de la BDNB » (daté) est repris aussi ;
 *  - un ÉCHEC n'est jamais enregistré, donc jamais repris ;
 *  - la date d'origine est conservée : une donnée reprise ne « rajeunit » pas (au plus 30 jours après l'appel réel),
 *    et `bdnb_enriched_at` antérieure à la création de la recherche = « reprise » (cf. isReusedFromPrevious).
 */
export const REUSE_MAX_DAYS = 30;
const CHUNK = 50;
const ROW_LIMIT = 1000;

export type ReusedBuilding = {
  bdnbAnneeConstruction: number | null;
  bdnbHauteurMoyenne: number | null;
  bdnbSurfaceBatie: number | null;
  bdnbNbLots: number | null;
  bdnbNbNiveau: number | null;
  bdnbDpeBatiment: string | null;
  bdnbEnrichedAt: string;
};

export type ReusableRow = {
  identifiant_ban: string | null;
  bdnb_annee_construction: number | null;
  bdnb_hauteur_moyenne: number | null;
  bdnb_surface_batie: number | null;
  bdnb_nb_lots: number | null;
  bdnb_nb_niveau: number | null;
  bdnb_dpe_batiment: string | null;
  bdnb_enriched_at: string | null;
};

const COLUMNS =
  'identifiant_ban,bdnb_annee_construction,bdnb_hauteur_moyenne,bdnb_surface_batie,bdnb_nb_lots,bdnb_nb_niveau,bdnb_dpe_batiment,bdnb_enriched_at';

/** Pour chaque clé demandée : la ligne datée la plus récente de moins de 30 jours (fonction pure, testée). */
export function pickReusable(rows: ReusableRow[], keys: string[], now: Date = new Date()): Map<string, ReusedBuilding> {
  const wanted = new Set(keys);
  const since = now.getTime() - REUSE_MAX_DAYS * 24 * 3600 * 1000;
  const out = new Map<string, ReusedBuilding>();
  for (const r of rows) {
    const key = r.identifiant_ban;
    if (!key || !wanted.has(key) || !r.bdnb_enriched_at) continue;
    const at = Date.parse(r.bdnb_enriched_at);
    if (!Number.isFinite(at) || at < since || at > now.getTime() + 60_000) continue;
    const known = out.get(key);
    if (known && Date.parse(known.bdnbEnrichedAt) >= at) continue;
    out.set(key, {
      bdnbAnneeConstruction: r.bdnb_annee_construction,
      bdnbHauteurMoyenne: r.bdnb_hauteur_moyenne,
      bdnbSurfaceBatie: r.bdnb_surface_batie,
      bdnbNbLots: r.bdnb_nb_lots,
      bdnbNbNiveau: r.bdnb_nb_niveau,
      bdnbDpeBatiment: r.bdnb_dpe_batiment,
      bdnbEnrichedAt: r.bdnb_enriched_at,
    });
  }
  return out;
}

/**
 * Lit les bâtiments déjà enrichis par l'utilisateur connecté. Ne jette jamais : en cas d'erreur de lecture, on repart
 * simplement sans reprise (les boutons « Affiner » / « Voir le bâtiment » restent disponibles).
 */
export async function loadReusableBuildings(
  supabase: SupabaseClient,
  keys: string[],
  now: Date = new Date()
): Promise<Map<string, ReusedBuilding>> {
  const unique = [...new Set(keys.filter(Boolean))];
  const rows: ReusableRow[] = [];
  const since = new Date(now.getTime() - REUSE_MAX_DAYS * 24 * 3600 * 1000).toISOString();
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { data, error } = await supabase
      .from('dpe_candidate')
      .select(COLUMNS)
      .in('identifiant_ban', unique.slice(i, i + CHUNK))
      .not('bdnb_enriched_at', 'is', null)
      .gte('bdnb_enriched_at', since)
      .order('bdnb_enriched_at', { ascending: false })
      .limit(ROW_LIMIT);
    if (error) {
      console.error(`[building-reuse] lecture impossible, aucune donnée reprise : ${logSnippet(error.message)}`);
      continue;
    }
    rows.push(...((data ?? []) as ReusableRow[]));
  }
  return pickReusable(rows, unique, now);
}

/** Donnée obtenue avant la création de cette recherche = reprise d'une recherche précédente (un clic récent est postérieur). */
export function isReusedFromPrevious(enrichedAt: string | null, queryCreatedAt: string | null | undefined): boolean {
  if (!enrichedAt || !queryCreatedAt) return false;
  const a = Date.parse(enrichedAt);
  const b = Date.parse(queryCreatedAt);
  return Number.isFinite(a) && Number.isFinite(b) && a < b;
}
