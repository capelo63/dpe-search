import type { NewCandidate, newSearchQuerySchema } from '@/types/dpe';
import type { AdemeMatch } from '@/lib/ademe';
import type { ScoringQuery } from '@/lib/scoring';
import type { ReusedBuilding } from '@/lib/building-reuse';

// Partie commune à la recherche d'un compte (POST /api/queries) et à la recherche sans compte (POST /api/visiteur/recherche) :
// critères retenus, classement et forme d'un candidat. Aucune écriture, aucun appel réseau.

export type SearchInput = ReturnType<typeof newSearchQuerySchema.parse>;

/** Une maison n'a ni étage, ni niveaux d'immeuble, ni lots : ces critères sont ignorés, même envoyés directement à l'API. */
export function criteresEffectifs(d: SearchInput): SearchInput {
  return d.typeElargi || d.typeBien === 'maison'
    ? {
        ...d,
        typeBien: d.typeElargi ? null : d.typeBien,
        etage: undefined,
        nbNiveaux: undefined,
        nbNiveauMax: undefined,
        nbLotsMin: undefined,
        nbLotsMax: undefined,
      }
    : d;
}

export function bornesSurface(input: SearchInput): { surfaceMin: number | null; surfaceMax: number | null } {
  return {
    surfaceMin: input.surfaceApprox != null ? input.surfaceApprox * (1 - input.surfaceTolerancePct / 100) : null,
    surfaceMax: input.surfaceApprox != null ? input.surfaceApprox * (1 + input.surfaceTolerancePct / 100) : null,
  };
}

export function requeteDeClassement(input: SearchInput): ScoringQuery {
  return {
    consoEpMin: input.consoEp,
    emissionGesMin: input.emissionGes ?? null,
    ...bornesSurface(input),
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
}

/** AdemeMatch -> candidat (données du bâtiment : reprises d'une recherche précédente de l'utilisateur, sinon vides — enrichissement à la demande). */
export function buildCandidate(queryId: string, m: AdemeMatch, fallbackCodePostal = '', reused?: ReusedBuilding): NewCandidate {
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
