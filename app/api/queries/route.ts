import { NextResponse } from 'next/server';
import { newSearchQuerySchema, type NewCandidate, type NewSearchQuery } from '@/types/dpe';
import { searchDpeDetailed } from '@/lib/ademe';
import { scoreCandidate, type ScoringQuery } from '@/lib/scoring';
import { keepBestAddresses } from '@/lib/group';
import type { AdemeMatch } from '@/lib/ademe';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { searchQueryToInsertRow, candidateToInsertRow } from '@/lib/db';
import { computeDpeLabels } from '@/lib/dpe-labels';
import { isKnownPostalCode } from '@/lib/communes';
import { liberer, libererModification, lireModifications, poserMarqueur, reserverModification, reserverRechercheMinute } from '@/lib/quota';
import { lireQuotaRecherches, reserverRechercheMois } from '@/lib/quota-email';
import { signatureRecherche } from '@/lib/signature-recherche';
import { MODIFICATIONS_GRATUITES_PAR_MOIS } from '@/lib/limites';
import { limiteRecherchesMensuelle } from '@/lib/limites';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { loadReusableBuildings, type ReusedBuilding } from '@/lib/building-reuse';
import { CANDIDATE_OPTIONAL_COLUMNS, DEGRADED_NAME, QUERY_OPTIONAL_COLUMNS, missingColumn, stripColumns } from '@/lib/optional-columns';
import { CORPS_MAX } from '@/lib/bornes';
import { lireCorpsJson } from '@/lib/corps-requete';
import { apiError, logServerError } from '@/lib/api-error';
import { estDomaineJetable } from '@/lib/domaines-jetables';

// Durée maximale de la fonction (secondes). 60 s est le plafond du plan Hobby de Vercel (sans Fluid Compute) et
// reste valable sur Pro : une recherche (ADEME paginée : 3 pages au plus, ~1 s chacune ; Supabase) tient très largement
// dedans ; la BDNB, elle, n'est jamais appelée ici (cf. /enrich). À relever (jusqu'à 300 s) seulement sur un plan qui le permet.
export const maxDuration = 60;

/**
 * Flow synchrone V0 (budget round-trip cible : ≤4s) : valide la saisie,
 * interroge ADEME sur la signature exacte, persiste la query et ses
 * candidats (SANS appel BDNB : cf. POST /api/queries/[id]/enrich, à la demande) dans Supabase, retourne queryId. Pas de polling/SSE : le client
 * attend la réponse puis redirige vers /shortlist/[queryId] qui SSR-fetche
 * depuis Supabase.
 *
 * Session requise (401 sinon), user_id assigné automatiquement sur la query
 * créée depuis la session — jamais depuis le corps de la requête (cf.
 * newSearchQuerySchema, qui ne porte d'ailleurs aucun champ userId). Limite
 * de débit par utilisateur avant d'appeler ADEME/BDNB (cf. lib/quota.ts).
 */
export async function POST(request: Request) {
  let supabase;
  try {
    supabase = await getSupabaseServerClient();
  } catch (err) {
    logServerError('api/queries', err);
    return apiError('indisponible', 500);
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return apiError('authentification', 401);
  }
  // Adresse temporaire : refus avant toute réservation. Seul ce contrôle fait foi (celui de la connexion est un confort).
  if (estDomaineJetable(user.email)) return apiError('adresse_non_acceptee', 403);

  // Limite de débit partagée entre instances : RECHERCHES_PAR_MINUTE par minute et par compte (lib/quota.ts).
  const minute = await reserverRechercheMinute(user.id);
  if (!minute) return apiError('indisponible', 503);
  if (!minute.ok) {
    return apiError('trop_rapide', 429, 'Trop de recherches en peu de temps. Réessaie dans un instant.', {
      reessayerDans: minute.reessayerDans ?? 60,
    });
  }

  const corps = await lireCorpsJson(request, CORPS_MAX.recherche);
  if (corps.tropGros) return apiError('corps_trop_gros', 413);
  const json = corps.json;
  if (json === null) {
    return apiError('validation', 400, 'Corps de requête JSON invalide');
  }

  const parsed = newSearchQuerySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Requête invalide', code: 'validation' },
      { status: 400 }
    );
  }
  // Une maison n'a ni étage, ni niveaux d'immeuble, ni lots : ces critères sont ignorés, même envoyés directement à l'API.
  const input =
    parsed.data.typeElargi || parsed.data.typeBien === 'maison'
      ? {
          ...parsed.data,
          typeBien: parsed.data.typeElargi ? null : parsed.data.typeBien,
          etage: undefined,
          nbNiveaux: undefined,
          nbNiveauMax: undefined,
          nbLotsMin: undefined,
          nbLotsMax: undefined,
        }
      : parsed.data;

  // Un code postal doit exister dans la table La Poste (lib/communes.ts : serveur seulement, hors bundle client).
  const unknown = input.codesPostaux.filter((cp) => !isKnownPostalCode(cp));
  if (unknown.length > 0) {
    return NextResponse.json(
      { error: `Code postal inconnu : ${unknown.join(', ')}`, code: 'validation' },
      { status: 400 }
    );
  }

  // Signature de la recherche (type, consommation, GES, zone) : les critères facultatifs n'en font pas partie. Calculée ici, jamais
  // fournie par le navigateur. Marqueur illisible : on refuse (jamais de passage gratuit par défaut).
  const signature = signatureRecherche(input);
  const etat = await lireModifications(user.id, signature);
  if (!etat) return apiError('indisponible', 503);

  // Relance d'une recherche déjà décomptée ce mois-ci : gratuite (dans la limite des modifications gratuites), et traitée AVANT le
  // quota mensuel, donc possible même à 0. Limite atteinte : repli sur le chemin normal (décompte comme une nouvelle recherche).
  if (etat.marqueur) {
    const modif = await reserverModification(user.id, signature);
    if (!modif) return apiError('indisponible', 503);
    if (modif.ok) {
      const quota = await lireQuotaRecherches(user);
      const outcome: SearchOutcome = {
        counted: false,
        gratuite: true,
        restantes: quota ? quota.restantes : null,
        modificationsRestantes: Math.max(0, MODIFICATIONS_GRATUITES_PAR_MOIS - modif.valeur),
      };
      let gratuit: Response;
      try {
        gratuit = await executeSearch(supabase, user, input, outcome);
      } catch (err) {
        await libererModification(user.id, signature, modif.periode);
        throw err;
      }
      if (!outcome.counted) await libererModification(user.id, signature, modif.periode);
      return gratuit;
    }
  }

  // Quota mensuel (par adresse normalisée, sinon par compte ; mois civil à Paris) : on RÉSERVE d'abord (atomique, côté base : aucun envoi parallèle ne
  // dépasse la limite), puis on rembourse si la recherche ne trouve aucun candidat ou échoue. Compteur illisible : on refuse.
  const limite = limiteRecherchesMensuelle();
  const reservation = await reserverRechercheMois(user);
  if (!reservation) return apiError('indisponible', 503);
  if (!reservation.ok) {
    return apiError('quota_epuise', 429, 'Tu as utilisé tes recherches gratuites de ce mois-ci.', {
      renouvellement: reservation.renouvellement,
      limite,
      utilisees: reservation.valeur,
    });
  }

  const outcome: SearchOutcome = { counted: false, restantes: Math.max(0, limite - reservation.valeur) };
  let response: Response;
  try {
    response = await executeSearch(supabase, user, input, outcome);
  } catch (err) {
    await reservation.rembourser();
    throw err;
  }
  if (!outcome.counted) await reservation.rembourser();
  else await poserMarqueur(user.id, signature);
  return response;
}

type SearchOutcome = { counted: boolean; restantes: number | null; gratuite?: boolean; modificationsRestantes?: number };
type SearchInput = ReturnType<typeof newSearchQuerySchema.parse>;

/** Recherche proprement dite (ADEME, enregistrement). `outcome.counted` : vrai seulement si au moins un candidat est enregistré. */
async function executeSearch(supabase: SupabaseClient, user: User, input: SearchInput, outcome: SearchOutcome): Promise<Response> {
  const surfaceMin =
    input.surfaceApprox != null ? input.surfaceApprox * (1 - input.surfaceTolerancePct / 100) : null;
  const surfaceMax =
    input.surfaceApprox != null ? input.surfaceApprox * (1 + input.surfaceTolerancePct / 100) : null;

  let ademeMatches;
  let ademeTruncated: { total: number; read: number } | null = null;
  try {
    const result = await searchDpeDetailed({
      codesPostaux: input.codesPostaux,
      consoEp: input.consoEp,
      emissionGes: input.emissionGes,
      chercherToutMarseille: input.chercherToutMarseille,
      typeBien: input.typeBien,
      surfaceMin,
      surfaceMax,
      immeublesFiltresParSurface: input.typeElargi === true,
    });
    ademeMatches = result.matches;
    // Liste incomplète (plafond de lignes atteint) : la réponse le dit, l'interface l'affiche.
    if (result.truncated) ademeTruncated = { total: result.total, read: result.matches.length };
  } catch (err) {
    logServerError('api/queries ADEME', err);
    return apiError('indisponible', 502, 'La recherche DPE est momentanément indisponible. Réessaie dans un instant.');
  }

  // Aucun appel BDNB ici : le classement part de l'ADEME seule et s'affiche tout de suite. Les données du
  // bâtiment sont demandées par l'utilisateur sur la page de résultats (POST /api/queries/[id]/enrich :
  // « Affiner avec les données du bâtiment » / « Voir le bâtiment »), ce qui protège le quota BDNB.
  const scoringQuery: ScoringQuery = {
    consoEpMin: input.consoEp,
    emissionGesMin: input.emissionGes ?? null,
    surfaceMin,
    surfaceMax,
    etageMin: input.etage ?? null,
    dateDpe: input.dateDpe ?? null,
    energieFinaleKwh: input.energieFinaleKwh ?? null,
    nbNiveaux: input.nbNiveaux ?? null,
    anneeConstruction: input.anneeConstruction ?? null,
    nbNiveauMax: input.nbNiveauMax ?? null,
    nbLotsMin: input.nbLotsMin ?? null,
    nbLotsMax: input.nbLotsMax ?? null,
    typeBien: input.typeBien,
  };

  // Le client calcule et envoie normalement déjà les étiquettes (via
  // lib/dpe-labels.ts, sauf surcharge manuelle) ; ce repli serveur les
  // recalcule si elles manquent malgré tout — mêmes seuils, une seule
  // implémentation. etiquetteDpe est garantie calculable (consoEp reste
  // obligatoire), etiquetteGes reste null sans émission ni surcharge.
  const computedLabels = computeDpeLabels(input.consoEp, input.emissionGes);
  const etiquetteDpe = input.etiquetteDpe ?? computedLabels.etiquetteDpe;
  const etiquetteGes = input.etiquetteGes ?? computedLabels.etiquetteGes;

  // code_postal (colonne NOT NULL historique) sert d'affichage "principal"
  // compact (historique, en-tête shortlist) — jamais lu quand
  // chercherToutMarseille est vrai (l'UI affiche "Tout Marseille" à la
  // place). Sans code coché, on prend celui du premier DPE trouvé (jamais un arrondissement arbitraire), sinon vide.
  const primaryCodePostal = input.codesPostaux[0] ?? ademeMatches.find((m) => m.codePostalBan)?.codePostalBan ?? '';

  const newQuery: NewSearchQuery = {
    userId: user.id,
    codePostal: primaryCodePostal,
    codesPostaux: input.codesPostaux.length > 0 ? input.codesPostaux : null,
    etiquetteDpe,
    etiquetteGes,
    consoEpMin: input.consoEp,
    consoEpMax: input.consoEp,
    emissionGesMin: input.emissionGes ?? null,
    emissionGesMax: input.emissionGes ?? null,
    surfaceMin,
    surfaceMax,
    etageMin: input.etage ?? null,
    etageMax: input.etage ?? null,
    nbLotsMin: input.nbLotsMin ?? null,
    nbLotsMax: input.nbLotsMax ?? null,
    nbNiveauMax: input.nbNiveauMax ?? null,
    anneeConstruction: input.anneeConstruction ?? null,
    dateDpe: input.dateDpe ?? null,
    energieFinaleKwh: input.energieFinaleKwh ?? null,
    nbNiveaux: input.nbNiveaux ?? null,
    chercherToutMarseille: input.chercherToutMarseille,
    typeBien: input.typeBien,
    listingUrl: input.listingUrl ?? null,
    listingAgence: input.listingAgence ?? null,
    notes: input.notes ?? null,
  };

  // Colonne facultative absente de la base (migration pas encore jouée) : on réessaie sans elle plutôt que de bloquer.
  const degraded: string[] = [];
  let insertRow: Record<string, unknown> = searchQueryToInsertRow(newQuery);
  let { data: queryRow, error: queryError } = await supabase.from('dpe_search_query').insert(insertRow).select('id').single();
  // Une colonne manquante à la fois (PostgREST n'en nomme qu'une) : on retire celle désignée et on réessaie.
  const dropped: string[] = [];
  for (let i = 0; i < QUERY_OPTIONAL_COLUMNS.length; i++) {
    const col = missingColumn(queryError, QUERY_OPTIONAL_COLUMNS);
    if (!col) break;
    console.error(`[api/queries] colonne facultative absente (${queryError?.code}) : ${queryError?.message} — nouvel essai sans ${col}`);
    insertRow = stripColumns(insertRow, [col]);
    dropped.push(col);
    ({ data: queryRow, error: queryError } = await supabase.from('dpe_search_query').insert(insertRow).select('id').single());
  }
  if (!queryError) for (const col of dropped) if (!degraded.includes(DEGRADED_NAME[col])) degraded.push(DEGRADED_NAME[col]);

  if (queryError || !queryRow) {
    logServerError('api/queries enregistrement de la recherche', queryError);
    return apiError('indisponible', 500, "L'enregistrement de la recherche a échoué. Réessaie dans un instant.");
  }

  const queryId = queryRow.id as string;

  // Niveaux calculés avec l'enrichissement BDNB, classement, PUIS limite aux
  // 100 meilleures adresses (jamais avant le classement).
  // Données de bâtiment déjà obtenues par CET utilisateur (recherches précédentes, moins de 30 jours) : reprises sans appel BDNB.
  const reusable = await loadReusableBuildings(
    supabase,
    ademeMatches.map((m) => m.identifiantBan).filter((k): k is string => !!k)
  );
  const allCandidates = ademeMatches.map((m) => buildCandidate(queryId, m, primaryCodePostal, m.identifiantBan ? reusable.get(m.identifiantBan) : undefined));
  const { keptIndexes, totalAddresses } = keepBestAddresses(
    allCandidates.map((candidate) => ({ candidate, score: scoreCandidate(scoringQuery, candidate) }))
  );
  const keptCandidates = keptIndexes.map((i) => allCandidates[i]);

  if (keptCandidates.length > 0) {
    const candidateRows = keptCandidates.map((candidate) => candidateToInsertRow(candidate));

    let rowsToInsert: Record<string, unknown>[] = candidateRows;
    let { error: candidatesError } = await supabase.from('dpe_candidate').insert(rowsToInsert);
    const droppedCandidateCols: string[] = [];
    for (let i = 0; i < CANDIDATE_OPTIONAL_COLUMNS.length; i++) {
      const col = missingColumn(candidatesError, CANDIDATE_OPTIONAL_COLUMNS);
      if (!col) break;
      console.error(`[api/queries] colonne facultative absente (${candidatesError?.code}) : ${candidatesError?.message} — nouvel essai sans ${col}`);
      rowsToInsert = rowsToInsert.map((r) => stripColumns(r, [col]));
      droppedCandidateCols.push(col);
      ({ error: candidatesError } = await supabase.from('dpe_candidate').insert(rowsToInsert));
    }
    if (!candidatesError) for (const col of droppedCandidateCols) if (!degraded.includes(DEGRADED_NAME[col])) degraded.push(DEGRADED_NAME[col]);
    if (candidatesError) {
      logServerError('api/queries enregistrement des candidats', candidatesError);
      return apiError('indisponible', 500, "L'enregistrement des résultats a échoué. Réessaie dans un instant.");
    }
  }

  // Décompté seulement si au moins un candidat est enregistré (0 résultat : remboursé par l'appelant).
  outcome.counted = keptCandidates.length > 0;
  const restantes = outcome.restantes == null ? null : outcome.counted || outcome.gratuite ? outcome.restantes : outcome.restantes + 1;
  // `totalAddresses` : adresses trouvées avant la limite des 100 meilleures.
  return NextResponse.json(
    {
      queryId,
      candidateCount: keptCandidates.length,
      totalAddresses,
      decompte: outcome.counted && !outcome.gratuite,
      ...(outcome.gratuite ? { gratuite: true, modificationsGratuitesRestantes: outcome.modificationsRestantes } : {}),
      ...(restantes != null ? { recherchesRestantes: restantes } : {}),
      ...(degraded.length ? { degraded } : {}),
      ...(ademeTruncated ? { truncated: ademeTruncated } : {}),
    },
    { status: 201 }
  );
}

/** AdemeMatch -> candidat à persister (données du bâtiment : reprises d'une recherche précédente de l'utilisateur, sinon vides — enrichissement à la demande). */
function buildCandidate(queryId: string, m: AdemeMatch, fallbackCodePostal = '', reused?: ReusedBuilding): NewCandidate {
  return {
    queryId,
    ademeNumero: m.numeroDpe,
    identifiantBan: m.identifiantBan,
    adresse: m.adresseBan,
    codePostal: m.codePostalBan ?? fallbackCodePostal,
    latitude: m.latitude,
    longitude: m.longitude,
    consoEp: m.consoEp,
    emissionGes: m.emissionGes,
    surfaceHabitable: m.surfaceHabitable,
    dateEtablissementDpe: m.dateEtablissementDpe,
    dateVisiteDiagnostiqueur: m.dateVisiteDiagnostiqueur,
    dateReceptionDpe: m.dateReceptionDpe,
    etageAdeme: m.numeroEtageAppartement,
    consoEfAdeme: m.consoEf,
    ademePortee: m.portee,
    anneeConstructionAdeme: m.anneeConstruction,
    periodeConstruction: m.periodeConstruction,
    // Données du bâtiment : demandées à la demande (cf. POST /api/queries/[id]/enrich), jamais ici.
    bdnbAnneeConstruction: reused?.bdnbAnneeConstruction ?? null,
    bdnbHauteurMoyenne: reused?.bdnbHauteurMoyenne ?? null,
    bdnbSurfaceBatie: reused?.bdnbSurfaceBatie ?? null,
    bdnbNbLots: reused?.bdnbNbLots ?? null,
    bdnbNbNiveau: reused?.bdnbNbNiveau ?? null,
    bdnbDpeBatiment: reused?.bdnbDpeBatiment ?? null,
    bdnbEnrichedAt: reused?.bdnbEnrichedAt ?? null,
    status: 'a_verifier',
    notes: null,
  };
}
