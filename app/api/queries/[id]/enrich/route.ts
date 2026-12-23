import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { candidateFromRow, searchQueryFromRow, type CandidateRow, type SearchQueryRow } from '@/lib/db';
import { enrichBuildingsDetailed, targetKey } from '@/lib/bdnb';
import { premierDuMoisSuivant } from '@/lib/quota-format';
import { planEnrichment } from '@/lib/enrich-plan';

import type { ScoringQuery } from '@/lib/scoring';
import { CORPS_MAX, IDENTIFIANT_MAX } from '@/lib/bornes';
import { lireCorpsJson } from '@/lib/corps-requete';
import { apiError, logServerError } from '@/lib/api-error';
import { logId, logSnippet } from '@/lib/log-id';
import { liberer, lireAffinagesRestants, reserverAffinageHeure, reserverAffinageRecherche, reserverVoirBatimentHeure, type Reservation } from '@/lib/quota';
import { AFFINAGES_PAR_RECHERCHE } from '@/lib/limites';

// Durée maximale (secondes) : 60 s = plafond du plan Hobby de Vercel (sans Fluid Compute). Les requêtes BDNB sont limitées
// à 15 s chacune et l'appel entier à un budget de 40 s (BDNB_BUDGET_MS) : il rend la main avant la coupure.
export const maxDuration = 60;

const bodySchema = z.object({ candidateId: z.string().min(1).max(IDENTIFIANT_MAX).optional() }).strict();

/**
 * Enrichissement BDNB À LA DEMANDE (jamais automatique : POST /api/queries n'appelle plus la BDNB).
 *  - sans `candidateId` : « Affiner avec les données du bâtiment » — jusqu'à 25 bâtiments (cf. lib/enrich-plan.ts) ;
 *  - avec `candidateId` : « Voir le bâtiment » — une seule requête.
 * Un candidat déjà enrichi (`bdnb_enriched_at`) n'est jamais réinterrogé : un second clic ne fait aucun appel.
 * « Trouvé » et « absent de la BDNB » sont enregistrés (avec la date) ; un ÉCHEC (504, 429 persistant…) ne l'est
 * JAMAIS : le candidat reste non enrichi, on peut réessayer. Réponse : les lignes mises à jour + les compteurs.
 *
 * Session requise (401 sinon) ; l'isolation par utilisateur est assurée par les policies RLS (recherche parente).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const corps = await lireCorpsJson(request, CORPS_MAX.court);
  if (corps.tropGros) return apiError('corps_trop_gros', 413);
  const parsed = bodySchema.safeParse(corps.json ?? {});
  if (!parsed.success) return apiError('validation', 400);

  let supabase;
  try {
    supabase = await getSupabaseServerClient();
  } catch (err) {
    logServerError('api/queries/enrich', err);
    return apiError('indisponible', 500);
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return apiError('authentification', 401);

  const { data: queryRow, error: queryError } = await supabase.from('dpe_search_query').select('*').eq('id', id).single();
  if (queryError || !queryRow) return apiError('introuvable', 404, 'Recherche introuvable');
  const { data: candidateRows, error: candidatesError } = await supabase
    .from('dpe_candidate')
    .select('*')
    .eq('query_id', id)
    .order('created_at', { ascending: true });
  if (candidatesError) {
    logServerError('api/queries/enrich chargement des candidats', candidatesError);
    return apiError('indisponible', 500);
  }

  const q = searchQueryFromRow(queryRow as SearchQueryRow);
  const candidates = (candidateRows ?? []).map((r) => candidateFromRow(r as CandidateRow));
  if (parsed.data.candidateId && !candidates.some((c) => c.id === parsed.data.candidateId)) {
    return apiError('introuvable', 404, 'Candidat introuvable');
  }

  const scoringQuery: ScoringQuery = {
    consoEpMin: q.consoEpMin,
    emissionGesMin: q.emissionGesMin,
    surfaceMin: q.surfaceMin,
    surfaceMax: q.surfaceMax,
    etageMin: q.etageMin,
    dateDpe: q.dateDpe,
    energieFinaleKwh: q.energieFinaleKwh ?? null,
    nbNiveaux: q.nbNiveaux ?? null,
    anneeConstruction: q.anneeConstruction,
    nbNiveauMax: q.nbNiveauMax,
    nbLotsMin: q.nbLotsMin,
    nbLotsMax: q.nbLotsMax,
  };
  const plan = planEnrichment(scoringQuery, candidates, { candidateId: parsed.data.candidateId });
  // Outre-mer : « données du bâtiment indisponibles pour ce territoire » (≠ « absent de la BDNB »). Réponse avant toute réservation :
  // ni limite d'affinage, ni compteur global BDNB, ni appel BDNB ; rien n'est enregistré sur les candidats.
  const empty = { updated: [] as CandidateRow[], requests: 0, found: 0, absent: 0, failed: 0, rateLimited: false, noNumber: plan.noNumber, ...(plan.territoireIndisponible ? { territoireIndisponible: true } : {}) };
  if (plan.targets.length === 0) return NextResponse.json(empty);

  // Limites d'affinage (compteurs partagés, lib/quota.ts) : on RÉSERVE avant d'appeler la BDNB, on rembourse si rien n'a été
  // demandé à la BDNB (résultats servis par le cache, échec avant tout appel, plafond global). « Voir le bâtiment » (une seule
  // adresse) ne consomme que sa propre limite horaire, plus large.
  const reserved: { portee: string; cle: string; reservation: Reservation }[] = [];
  const refundAll = async () => {
    for (const r of reserved.splice(0)) await liberer(r.portee, r.cle, r.reservation.periode);
  };
  if (parsed.data.candidateId) {
    const heure = await reserverVoirBatimentHeure(user.id);
    if (!heure) return apiError('indisponible', 503);
    if (!heure.ok) return apiError('trop_rapide', 429, undefined, { reessayerDans: heure.reessayerDans ?? 3600 });
  } else {
    const parRecherche = await reserverAffinageRecherche(id);
    if (!parRecherche) return apiError('indisponible', 503);
    if (!parRecherche.ok) {
      return apiError('quota_epuise', 429, `Tu as utilisé les ${AFFINAGES_PAR_RECHERCHE} affinages de cette recherche.`, { affinagesRestants: 0 });
    }
    reserved.push({ portee: 'affinage_recherche', cle: id, reservation: parRecherche });
    const parHeure = await reserverAffinageHeure(user.id);
    if (!parHeure) {
      await refundAll();
      return apiError('indisponible', 503);
    }
    if (!parHeure.ok) {
      await refundAll();
      return apiError('trop_rapide', 429, 'Beaucoup d\'affinages en peu de temps. Réessaie dans un instant.', { reessayerDans: parHeure.reessayerDans ?? 3600 });
    }
    reserved.push({ portee: 'affinage_heure', cle: user.id, reservation: parHeure });
  }

  let result;
  try {
    result = await enrichBuildingsDetailed(plan.targets, { typeBien: q.typeBien });
  } catch (err) {
    await refundAll();
    throw err;
  }
  const { outcomes, requests, rateLimited, plafondGlobal } = result;
  // Rien demandé à la BDNB (cache, ou plafond global atteint avant toute requête) : l'affinage n'est pas décompté.
  if (requests === 0) await refundAll();
  if (plafondGlobal && requests === 0) {
    return apiError('plafond_global', 503, undefined, { renouvellement: plafondGlobal.renouvellement ?? premierDuMoisSuivant() });
  }

  const now = new Date().toISOString();
  const updated: CandidateRow[] = [];
  let found = 0;
  let absent = 0;
  let failed = 0;
  for (const t of plan.targets) {
    const key = targetKey(t);
    const o = outcomes.get(key);
    if (o?.status === 'rejected') {
      absent += 1; // refus définitif de l'API (4xx) : « pas de données de bâtiment », mais rien n'est enregistré (un autre jour, la clé peut aboutir)
      continue;
    }
    if (o?.status === 'unavailable') continue; // jamais atteint (le plan écarte l'outre-mer) : rien à enregistrer
    if (!o || o.status === 'failed') {
      failed += 1; // rien n'est enregistré : ni « non apparié », ni date d'enrichissement
      continue;
    }
    const values =
      o.status === 'found'
        ? {
            bdnb_annee_construction: o.value.anneeConstruction,
            bdnb_hauteur_moyenne: o.value.hauteurMoyenne,
            bdnb_surface_batie: o.value.surfaceEmpriseSol,
            bdnb_nb_lots: o.value.nbLots,
            bdnb_nb_niveau: o.value.nbNiveau,
            bdnb_dpe_batiment: o.value.dpeBatiment,
            bdnb_enriched_at: now,
          }
        : {
            bdnb_annee_construction: null,
            bdnb_hauteur_moyenne: null,
            bdnb_surface_batie: null,
            bdnb_nb_lots: null,
            bdnb_nb_niveau: null,
            bdnb_dpe_batiment: null,
            bdnb_enriched_at: now, // réponse vide authentique : « absent de la BDNB », daté pour ne pas être redemandé
          };
    const { data, error } = await supabase
      .from('dpe_candidate')
      .update(values)
      .eq('query_id', id)
      .eq('identifiant_ban', t.identifiantBan as string)
      .select('*');
    if (error) {
      console.error(`[api/queries/enrich] enregistrement impossible pour ${logId(t.identifiantBan)} : ${logSnippet(error.message)}`);
      failed += 1;
      continue;
    }
    if (o.status === 'found') found += 1;
    else absent += 1;
    updated.push(...((data ?? []) as CandidateRow[]));
  }

  const affinagesRestants = parsed.data.candidateId ? undefined : await lireAffinagesRestants(id);
  return NextResponse.json({
    updated, requests, found, absent, failed, rateLimited, noNumber: false,
    ...(plafondGlobal ? { plafondGlobal: true, renouvellement: plafondGlobal.renouvellement ?? premierDuMoisSuivant() } : {}),
    ...(affinagesRestants != null ? { affinagesRestants } : {}),
  });
}
