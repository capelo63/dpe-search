import { newSearchQuerySchema, type Candidate, type SearchQuery } from '@/types/dpe';
import { AdemeHttpError, searchDpeDetailed } from '@/lib/ademe';
import { scoreCandidate } from '@/lib/scoring';
import { keepBestAddresses } from '@/lib/group';
import { isKnownPostalCode } from '@/lib/communes';
import { computeDpeLabels } from '@/lib/dpe-labels';
import { communesOfCandidates, placeLabels } from '@/lib/places';
import { municipalityCenter } from '@/lib/ban';
import { dateFinBaseAdeme } from '@/lib/ademe';
import { hasMapPosition } from '@/lib/geo-france';
import { formatDate } from '@/lib/scoring';
import { bornesSurface, buildCandidate, criteresEffectifs, requeteDeClassement, type SearchInput } from '@/lib/recherche-coeur';
import { empreinteIp, rechercheVisiteurActive, reserverRechercheVisiteur, type RaisonRefus } from '@/lib/quota-visiteur';
import { verifierJetonTurnstile } from '@/lib/turnstile-serveur';
import { clientIp } from '@/lib/contact-guard';
import { VISITEUR_ADRESSES_MAX } from '@/lib/limites';
import { CORPS_MAX } from '@/lib/bornes';
import { COPY } from '@/lib/copy';
import { lireCorpsJson } from '@/lib/corps-requete';
import { apiError } from '@/lib/api-error';

export const maxDuration = 60;

/**
 * Recherche sans compte, DÉSACTIVÉE par défaut (RECHERCHE_VISITEUR_ACTIVE, cf. docs/quotas.md). Rien n'est enregistré : ni
 * recherche, ni résultat ; aucun appel BDNB. Ni le lien d'annonce, ni l'agence, ni les notes ne sont repris. Aucun critère, aucune
 * adresse IP et aucun jeton ne sont journalisés.
 *
 * Ordre : activation, corps borné et critères valides (rien n'est consommé), empreinte de la connexion, jeton Turnstile,
 * réservation des compteurs, puis ADEME. Tout élément illisible ou absent : refus.
 */
export async function POST(request: Request) {
  if (!rechercheVisiteurActive()) return sansCache(apiError('introuvable', 404));
  return sansCache(await rechercher(request));
}

function sansCache(res: Response): Response {
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

async function rechercher(request: Request): Promise<Response> {
  const corps = await lireCorpsJson(request, CORPS_MAX.recherche);
  if (corps.tropGros) return apiError('corps_trop_gros', 413);
  // Le jeton est retiré avant la validation : le schéma des critères refuse tout champ inconnu.
  const json = corps.json;
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return apiError('validation', 400);
  const { jeton, ...criteres } = json as Record<string, unknown>;
  const parsed = newSearchQuerySchema.safeParse(criteres);
  if (!parsed.success) return apiError('validation', 400);
  const input = criteresEffectifs(parsed.data);
  const inconnus = input.codesPostaux.filter((cp) => !isKnownPostalCode(cp));
  if (inconnus.length > 0) return apiError('validation', 400, `Code postal inconnu : ${inconnus.join(', ')}`);

  const cle = empreinteIp(clientIp(request.headers));
  if (!cle) {
    console.warn('[api/visiteur] empreinte impossible : VISITEUR_IP_SECRET absente ou trop courte, ou adresse illisible');
    return apiError('indisponible', 503);
  }
  const verdict = await verifierJetonTurnstile(jeton);
  if (verdict === 'refuse') return apiError('verification', 403);
  if (verdict !== 'ok') return apiError('indisponible', 503);

  const reservation = await reserverRechercheVisiteur(cle);
  if (!reservation.ok) return refuser(reservation.raison, reservation.renouvellement, reservation.reessayerDans);

  let trouvees = false;
  try {
    const resultat = await interroger(input);
    trouvees = resultat.candidates.length > 0;
    // Ce que la prochaine recherche s'entendrait répondre : la page retire alors son bouton.
    const refusSuivant = trouvees ? 'recherche' : reservation.dernierEssai ? 'essais' : null;
    return Response.json({ ...resultat, refusSuivant });
  } catch (err) {
    // Le statut seul : le message d'erreur de l'ADEME peut reprendre les critères.
    console.error(`[api/visiteur] recherche impossible : ${err instanceof AdemeHttpError ? `ADEME HTTP ${err.status}` : 'réseau ou erreur interne'}`);
    return apiError('indisponible', 502, 'La recherche DPE est momentanément indisponible. Réessaie dans un instant.');
  } finally {
    if (!trouvees) await reservation.rendreResultat();
  }
}

function refuser(raison: RaisonRefus, renouvellement: string | null, reessayerDans: number | null): Response {
  switch (raison) {
    case 'essais':
      return apiError('visiteur_limite', 429, COPY.visiteur.refus.essais, { renouvellement });
    case 'recherche':
      return apiError('visiteur_limite', 429, COPY.visiteur.refus.recherche, { renouvellement });
    case 'affluence':
      return apiError('trop_rapide', 429, undefined, { reessayerDans: reessayerDans ?? 60 });
    case 'plafond':
      return apiError('plafond_global', 503, COPY.visiteur.refus.plafond, { renouvellement });
    default:
      return apiError('indisponible', 503);
  }
}

/** ADEME, classement, puis les VISITEUR_ADRESSES_MAX meilleures adresses, sous la forme attendue par la page de résultats. */
async function interroger(input: SearchInput) {
  const { surfaceMin, surfaceMax } = bornesSurface(input);
  const { matches, truncated, total } = await searchDpeDetailed({
    codesPostaux: input.codesPostaux,
    consoEp: input.consoEp,
    emissionGes: input.emissionGes,
    chercherToutMarseille: input.chercherToutMarseille,
    typeBien: input.typeBien,
    surfaceMin,
    surfaceMax,
    immeublesFiltresParSurface: input.typeElargi === true,
  });
  const codePostal = input.codesPostaux[0] ?? matches.find((m) => m.codePostalBan)?.codePostalBan ?? '';
  const createdAt = new Date().toISOString();
  const tous = matches.map((m) => buildCandidate('visiteur', m, codePostal));
  const classement = requeteDeClassement(input);
  const { keptIndexes, totalAddresses } = keepBestAddresses(
    tous.map((candidate) => ({ candidate, score: scoreCandidate(classement, candidate) })),
    VISITEUR_ADRESSES_MAX
  );
  const candidates: Candidate[] = keptIndexes.map((i, rang) => ({ ...tous[i], id: `v${rang + 1}`, createdAt }));

  const etiquettes = computeDpeLabels(input.consoEp, input.emissionGes);
  const query: SearchQuery = {
    id: 'visiteur',
    createdAt,
    userId: null,
    codePostal,
    codesPostaux: input.codesPostaux.length > 0 ? input.codesPostaux : null,
    etiquetteDpe: input.etiquetteDpe ?? etiquettes.etiquetteDpe,
    etiquetteGes: input.etiquetteGes ?? etiquettes.etiquetteGes,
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
    listingUrl: null,
    listingAgence: null,
    notes: null,
  };
  // Ce que la page de résultats d'un compte calcule côté serveur (table des communes, centre de carte, date de la base).
  const communeCenter = candidates.some(hasMapPosition) ? null : await municipalityCenter(query.codesPostaux?.[0] ?? query.codePostal);
  const finBase = candidates.length === 0 ? await dateFinBaseAdeme() : null;
  return {
    query,
    candidates,
    totalAddresses,
    lieux: placeLabels(query),
    communes: communesOfCandidates(candidates),
    communeCenter,
    finBase: finBase ? formatDate(finBase) : null,
    ...(truncated ? { truncated: { total, read: matches.length } } : {}),
  };
}
