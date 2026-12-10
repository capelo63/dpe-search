import { NextResponse } from 'next/server';
import { newSearchQuerySchema, type NewCandidate, type NewSearchQuery } from '@/types/dpe';
import { searchDpe } from '@/lib/ademe';
import { enrichBuildings, BDNB_ENRICHMENT_LIMIT, type BdnbEnrichment } from '@/lib/bdnb';
import { comparePreRank, scoreCandidate, type ScoringQuery } from '@/lib/scoring';
import { keepBestAddresses } from '@/lib/group';
import type { AdemeMatch } from '@/lib/ademe';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { searchQueryToInsertRow, candidateToInsertRow } from '@/lib/db';
import { computeDpeLabels } from '@/lib/dpe-labels';
import { MARSEILLE_CODES_POSTAUX } from '@/lib/marseille';
import { checkRateLimit } from '@/lib/rate-limit';
import { CANDIDATE_OPTIONAL_COLUMNS, DEGRADED_NAME, QUERY_OPTIONAL_COLUMNS, missingColumn, stripColumns } from '@/lib/optional-columns';

/**
 * Flow synchrone V0 (budget round-trip cible : ≤4s) : valide la saisie,
 * interroge ADEME sur la signature exacte, enrichit les candidats via BDNB
 * (en parallèle, cf. lib/bdnb.ts::enrichBuildings), persiste la query et ses
 * candidats dans Supabase, retourne queryId. Pas de polling/SSE : le client
 * attend la réponse puis redirige vers /shortlist/[queryId] qui SSR-fetche
 * depuis Supabase.
 *
 * Session requise (401 sinon), user_id assigné automatiquement sur la query
 * créée depuis la session — jamais depuis le corps de la requête (cf.
 * newSearchQuerySchema, qui ne porte d'ailleurs aucun champ userId). Limite
 * de débit par utilisateur avant d'appeler ADEME/BDNB (cf. lib/rate-limit.ts).
 */
export async function POST(request: Request) {
  let supabase;
  try {
    supabase = await getSupabaseServerClient();
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentification requise' }, { status: 401 });
  }

  const rateLimit = checkRateLimit(user.id);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: 'Trop de recherches, réessaie dans un instant.' },
      { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } }
    );
  }

  const json = await request.json().catch(() => null);
  if (json === null) {
    return NextResponse.json({ error: 'Corps de requête JSON invalide' }, { status: 400 });
  }

  const parsed = newSearchQuerySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Requête invalide', issues: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const input = parsed.data;

  const surfaceMin =
    input.surfaceApprox != null ? input.surfaceApprox * (1 - input.surfaceTolerancePct / 100) : null;
  const surfaceMax =
    input.surfaceApprox != null ? input.surfaceApprox * (1 + input.surfaceTolerancePct / 100) : null;

  let ademeMatches;
  try {
    ademeMatches = await searchDpe({
      codesPostaux: input.codesPostaux,
      consoEp: input.consoEp,
      emissionGes: input.emissionGes,
      chercherToutMarseille: input.chercherToutMarseille,
      surfaceMin,
      surfaceMax,
    });
  } catch (err) {
    return NextResponse.json(
      { error: `Recherche ADEME impossible : ${(err as Error).message}` },
      { status: 502 }
    );
  }

  // Quota BDNB (offre Open, plafond mensuel) : on n'enrichit que les
  // candidats les plus pertinents d'après ce qu'ADEME fournit déjà (surface,
  // date, année du DPE ; pré-classement `comparePreRank` : date et surface d'abord, conso/GES en dernier), jamais les ~100+ résultats bruts ; les clés
  // sans numéro de voie, les doublons et les clés déjà vues sont en plus
  // évités dans lib/bdnb.ts::enrichBuildings. Les candidats non enrichis
  // restent dans la shortlist, avec des critères BDNB « non vérifiés ».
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
  };
  const preScored = ademeMatches
    .map((m, index) => ({ index, score: scoreCandidate(scoringQuery, buildCandidate('', m, null)) }))
    .sort((a, b) => comparePreRank(a.score, b.score) || a.index - b.index);
  const toEnrich = new Set(preScored.slice(0, BDNB_ENRICHMENT_LIMIT).map((p) => p.index));

  // BDNB indisponible (timeout, 504, quota) : enrichBuildings ne lève pas, il
  // renvoie null pour les clés en échec — la recherche aboutit, les critères
  // BDNB restent « non vérifiés » (cf. lib/scoring.ts). `bdnbFailures` est
  // renvoyé au client à titre informatif.
  const bdnbStats = { failed: 0 };
  let enrichments;
  try {
    enrichments = await enrichBuildings(
      ademeMatches.map((m, i) => ({
        codeInsee: m.codeInseeBan,
        identifiantBan: toEnrich.has(i) ? m.identifiantBan : null,
      })),
      bdnbStats
    );
  } catch (err) {
    return NextResponse.json(
      { error: `Enrichissement BDNB impossible : ${(err as Error).message}` },
      { status: 502 }
    );
  }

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
  // place, cf. app/(app)/historique et app/(app)/shortlist), d'où le repli
  // arbitraire si aucun arrondissement individuel n'a été coché en plus.
  const primaryCodePostal = input.codesPostaux[0] ?? MARSEILLE_CODES_POSTAUX[0];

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
    return NextResponse.json(
      { error: `Enregistrement de la recherche impossible : ${queryError?.message ?? 'inconnu'}` },
      { status: 500 }
    );
  }

  const queryId = queryRow.id as string;

  // Niveaux calculés avec l'enrichissement BDNB, classement, PUIS limite aux
  // 100 meilleures adresses (jamais avant le classement).
  const now = new Date().toISOString();
  const allCandidates = ademeMatches.map((m, i) =>
    buildCandidate(queryId, m, enrichments[i], primaryCodePostal, now)
  );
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
      return NextResponse.json(
        { error: `Enregistrement des candidats impossible : ${candidatesError.message}` },
        { status: 500 }
      );
    }
  }

  // TODO(quota) : brief refonte UI — "5 recherches gratuites par mois" sur /.
  // Aucun quota n'est encore appliqué ici (pas d'objet de ce checkpoint UI).
  // Quand il existera, une recherche qui ne retourne aucun candidat
  // (ademeMatches.length === 0) ne doit pas être décomptée du quota.
  // `totalAddresses` : adresses trouvées avant la limite des 100 meilleures.
  return NextResponse.json(
    { queryId, candidateCount: keptCandidates.length, totalAddresses, bdnbFailures: bdnbStats.failed, ...(degraded.length ? { degraded } : {}) },
    { status: 201 }
  );
}

/** AdemeMatch (+ enrichissement BDNB éventuel) -> candidat à persister. */
function buildCandidate(
  queryId: string,
  m: AdemeMatch,
  enrichment: BdnbEnrichment | null | undefined,
  fallbackCodePostal = '',
  now = new Date().toISOString()
): NewCandidate {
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
    bdnbAnneeConstruction: enrichment?.anneeConstruction ?? null,
    bdnbHauteurMoyenne: enrichment?.hauteurMoyenne ?? null,
    bdnbSurfaceBatie: enrichment?.surfaceEmpriseSol ?? null,
    bdnbNbLots: enrichment?.nbLots ?? null,
    bdnbNbNiveau: enrichment?.nbNiveau ?? null,
    bdnbDpeBatiment: enrichment?.dpeBatiment ?? null,
    bdnbEnrichedAt: enrichment ? now : null,
    status: 'a_verifier',
    notes: null,
  };
}
