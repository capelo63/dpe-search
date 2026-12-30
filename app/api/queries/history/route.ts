import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { searchQueryFromRow, type SearchQueryRow } from '@/lib/db';
import { placeLabels } from '@/lib/places';
import type { CandidateStatus, SearchQuery } from '@/types/dpe';
import { HISTORIQUE_DECALAGE_MAX } from '@/lib/bornes';
import { apiError, logServerError } from '@/lib/api-error';
import { compterParAdresse, type LigneStatut } from '@/lib/historique-compte';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const querySchema = z
  .object({
    offset: z.coerce.number().int().min(0).max(HISTORIQUE_DECALAGE_MAX).default(0),
    limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  })
  .strict();

export type HistoryEntry = {
  query: SearchQuery;
  /** Nombre d'adresses (et non de diagnostics) ; `statusCounts` les répartit par statut. */
  candidateCount: number;
  statusCounts: Partial<Record<CandidateStatus, number>>;
  /** Libellé du lieu (« Tout Marseille », « 75015 Paris 15e »…), d'après la table des communes ; absent : codes postaux bruts. */
  place?: string;
};

/**
 * Liste "Mes recherches" (/historique) : toutes les recherches de
 * l'utilisateur connecté, triées de la plus récente à la plus ancienne,
 * paginées (offset/limit, "Voir plus" côté client). Ne dépend d'aucun id
 * mémorisé côté navigateur (contrairement à l'ancien POST
 * /api/queries/batch, qui résolvait une liste de localStorage — supprimé,
 * un utilisateur doit voir ses recherches depuis n'importe quel appareil).
 *
 * Pas de `.eq('user_id', ...)` explicite : les policies RLS
 * (dpe_search_query_select_own, supabase/migrations/20261130_rls_strict.sql)
 * filtrent déjà par utilisateur — le select ne peut de toute façon renvoyer
 * que les lignes de l'utilisateur courant. `count: 'exact'` donne le total
 * réel en base (pas la taille de la page chargée), pour l'affichage
 * "N recherches" côté client.
 */
export async function GET(request: Request) {
  let supabase;
  try {
    supabase = await getSupabaseServerClient();
  } catch (err) {
    logServerError('api/queries/history', err);
    return apiError('indisponible', 500);
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return apiError('authentification', 401);
  }

  const { searchParams } = new URL(request.url);
  const parsed = querySchema.safeParse(Object.fromEntries(searchParams));
  if (!parsed.success) {
    return apiError('validation', 400, 'Paramètres de pagination invalides');
  }
  const { offset, limit } = parsed.data;

  const {
    data: queryRows,
    error: queryError,
    count,
  } = await supabase
    .from('dpe_search_query')
    .select('*', { count: 'exact' })
    // Tri stable pour une pagination par offset : created_at seul ne suffit
    // pas, deux recherches peuvent partager exactement le même timestamp
    // (même now() au tick près) — sans tiebreaker, Postgres est alors libre
    // de les rendre dans un ordre différent d'une requête à l'autre, ce qui
    // peut dupliquer une ligne sur deux pages ou en faire disparaître une.
    // id (clé primaire, toujours unique) élimine toute égalité.
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(offset, offset + limit - 1);

  if (queryError) {
    logServerError('api/queries/history lecture', queryError);
    return apiError('indisponible', 500);
  }

  const ids = (queryRows ?? []).map((r) => r.id as string);
  let statusByQuery = new Map<string, Partial<Record<CandidateStatus, number>>>();
  if (ids.length > 0) {
    const { data: candidateRows, error: candidatesError } = await supabase
      .from('dpe_candidate')
      .select('query_id, status, identifiant_ban, adresse, latitude, longitude')
      .in('query_id', ids);

    if (candidatesError) {
      logServerError('api/queries/history candidats', candidatesError);
      return apiError('indisponible', 500);
    }

    // Comptes par adresse, pas par diagnostic (lib/historique-compte.ts).
    statusByQuery = compterParAdresse((candidateRows ?? []) as LigneStatut[]);
  }

  const entries: HistoryEntry[] = (queryRows ?? []).map((row) => {
    const query = searchQueryFromRow(row as SearchQueryRow);
    const statusCounts = statusByQuery.get(query.id) ?? {};
    const candidateCount = Object.values(statusCounts).reduce((a, b) => a + (b ?? 0), 0);
    return { query, candidateCount, statusCounts, place: placeLabels(query).join(', ') };
  });

  const total = count ?? 0;
  const hasMore = offset + entries.length < total;

  return NextResponse.json({ entries, total, hasMore });
}
