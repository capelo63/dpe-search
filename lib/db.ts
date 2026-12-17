import type { Candidate, CandidateStatus, Etiquette, NewCandidate, NewSearchQuery, SearchQuery } from '@/types/dpe';
import { validPosition } from './geo-france';

// Mapping camelCase (types/dpe.ts) <-> snake_case (colonnes Supabase), voir
// supabase/migrations/20260815_dpe_v0.sql + 20260816_dpe_v0_context_constraints.sql

export type SearchQueryRow = {
  id: string;
  created_at: string;
  user_id: string | null;
  code_postal: string;
  codes_postaux: string[] | null;
  etiquette_dpe: string;
  etiquette_ges: string | null;
  conso_ep_min: number | null;
  conso_ep_max: number | null;
  emission_ges_min: number | null;
  emission_ges_max: number | null;
  surface_min: number | null;
  surface_max: number | null;
  etage_min: number | null;
  etage_max: number | null;
  nb_lots_min: number | null;
  nb_lots_max: number | null;
  nb_niveau_max: number | null;
  // annee_construction_max : ancienne colonne (« construit avant X »), plus
  // lue ni écrite — sens différent de annee_construction (année ±1 an).
  annee_construction: number | null;
  date_dpe: string | null;
  energie_finale_kwh?: number | null;
  nb_niveaux?: number | null;
  chercher_tout_marseille: boolean;
  type_bien?: string | null;
  listing_url: string | null;
  listing_agence: string | null;
  // Ancienne colonne « prix affiché » : conservée en base (nullable), plus remplie ni lue par l'application.
  listing_prix?: number | null;
  notes: string | null;
};

export function searchQueryFromRow(row: SearchQueryRow): SearchQuery {
  return {
    id: row.id,
    createdAt: row.created_at,
    userId: row.user_id,
    codePostal: row.code_postal,
    codesPostaux: row.codes_postaux,
    etiquetteDpe: row.etiquette_dpe as Etiquette,
    etiquetteGes: row.etiquette_ges as Etiquette | null,
    consoEpMin: row.conso_ep_min,
    consoEpMax: row.conso_ep_max,
    emissionGesMin: row.emission_ges_min,
    emissionGesMax: row.emission_ges_max,
    surfaceMin: row.surface_min,
    surfaceMax: row.surface_max,
    etageMin: row.etage_min,
    etageMax: row.etage_max,
    nbLotsMin: row.nb_lots_min,
    nbLotsMax: row.nb_lots_max,
    nbNiveauMax: row.nb_niveau_max,
    anneeConstruction: row.annee_construction ?? null,
    dateDpe: row.date_dpe,
    energieFinaleKwh: row.energie_finale_kwh ?? null,
    nbNiveaux: row.nb_niveaux ?? null,
    chercherToutMarseille: row.chercher_tout_marseille,
    typeBien: row.type_bien === 'maison' || row.type_bien === 'appartement' ? row.type_bien : null,
    listingUrl: row.listing_url,
    listingAgence: row.listing_agence,
    notes: row.notes,
  };
}

export function searchQueryToInsertRow(q: NewSearchQuery): Omit<SearchQueryRow, 'id' | 'created_at'> {
  return {
    user_id: q.userId,
    code_postal: q.codePostal,
    codes_postaux: q.codesPostaux,
    etiquette_dpe: q.etiquetteDpe,
    etiquette_ges: q.etiquetteGes,
    conso_ep_min: q.consoEpMin,
    conso_ep_max: q.consoEpMax,
    emission_ges_min: q.emissionGesMin,
    emission_ges_max: q.emissionGesMax,
    surface_min: q.surfaceMin,
    surface_max: q.surfaceMax,
    etage_min: q.etageMin,
    etage_max: q.etageMax,
    nb_lots_min: q.nbLotsMin,
    nb_lots_max: q.nbLotsMax,
    nb_niveau_max: q.nbNiveauMax,
    annee_construction: q.anneeConstruction,
    date_dpe: q.dateDpe,
    energie_finale_kwh: q.energieFinaleKwh,
    nb_niveaux: q.nbNiveaux,
    chercher_tout_marseille: q.chercherToutMarseille,
    type_bien: q.typeBien,
    listing_url: q.listingUrl,
    listing_agence: q.listingAgence,
    notes: q.notes,
  };
}

export type CandidateRow = {
  id: string;
  query_id: string;
  ademe_numero: string | null;
  identifiant_ban: string | null;
  adresse: string;
  code_postal: string;
  latitude: number | null;
  longitude: number | null;
  conso_ep: number | null;
  emission_ges: number | null;
  surface_habitable: number | null;
  date_etablissement_dpe: string | null;
  date_visite_diagnostiqueur: string | null;
  date_reception_dpe: string | null;
  ademe_etage: number | null;
  ademe_conso_ef?: number | null;
  ademe_portee?: string | null;
  ademe_annee_construction: number | null;
  ademe_periode_construction: string | null;
  bdnb_annee_construction: number | null;
  bdnb_hauteur_moyenne: number | null;
  bdnb_surface_batie: number | null;
  bdnb_nb_lots: number | null;
  bdnb_nb_niveau: number | null;
  bdnb_dpe_batiment: string | null;
  bdnb_enriched_at: string | null;
  status: string;
  notes: string | null;
  created_at: string;
};

export function candidateFromRow(row: CandidateRow): Candidate {
  return {
    id: row.id,
    queryId: row.query_id,
    ademeNumero: row.ademe_numero,
    identifiantBan: row.identifiant_ban,
    adresse: row.adresse,
    codePostal: row.code_postal,
    // Positions déjà enregistrées avant le contrôle d'emprise (adresse non géocodée : point en plein golfe de Guinée) : écartées à la lecture.
    latitude: validPosition(row.latitude, row.longitude)?.latitude ?? null,
    longitude: validPosition(row.latitude, row.longitude)?.longitude ?? null,
    consoEp: row.conso_ep,
    emissionGes: row.emission_ges,
    surfaceHabitable: row.surface_habitable,
    dateEtablissementDpe: row.date_etablissement_dpe,
    dateVisiteDiagnostiqueur: row.date_visite_diagnostiqueur,
    dateReceptionDpe: row.date_reception_dpe,
    etageAdeme: row.ademe_etage ?? null,
    consoEfAdeme: row.ademe_conso_ef ?? null,
    ademePortee: row.ademe_portee === 'immeuble' || row.ademe_portee === 'logement' ? row.ademe_portee : null,
    anneeConstructionAdeme: row.ademe_annee_construction,
    periodeConstruction: row.ademe_periode_construction,
    bdnbAnneeConstruction: row.bdnb_annee_construction,
    bdnbHauteurMoyenne: row.bdnb_hauteur_moyenne,
    bdnbSurfaceBatie: row.bdnb_surface_batie,
    bdnbNbLots: row.bdnb_nb_lots,
    bdnbNbNiveau: row.bdnb_nb_niveau,
    bdnbDpeBatiment: row.bdnb_dpe_batiment,
    bdnbEnrichedAt: row.bdnb_enriched_at,
    status: row.status as CandidateStatus,
    notes: row.notes,
    createdAt: row.created_at,
  };
}

export function candidateToInsertRow(c: NewCandidate): Omit<CandidateRow, 'id' | 'created_at'> {
  return {
    query_id: c.queryId,
    ademe_numero: c.ademeNumero,
    identifiant_ban: c.identifiantBan,
    adresse: c.adresse,
    code_postal: c.codePostal,
    latitude: c.latitude,
    longitude: c.longitude,
    conso_ep: c.consoEp,
    emission_ges: c.emissionGes,
    surface_habitable: c.surfaceHabitable,
    date_etablissement_dpe: c.dateEtablissementDpe,
    date_visite_diagnostiqueur: c.dateVisiteDiagnostiqueur,
    date_reception_dpe: c.dateReceptionDpe,
    ademe_etage: c.etageAdeme,
    ademe_conso_ef: c.consoEfAdeme,
    ademe_portee: c.ademePortee,
    ademe_annee_construction: c.anneeConstructionAdeme,
    ademe_periode_construction: c.periodeConstruction,
    bdnb_annee_construction: c.bdnbAnneeConstruction,
    bdnb_hauteur_moyenne: c.bdnbHauteurMoyenne,
    bdnb_surface_batie: c.bdnbSurfaceBatie,
    bdnb_nb_lots: c.bdnbNbLots,
    bdnb_nb_niveau: c.bdnbNbNiveau,
    bdnb_dpe_batiment: c.bdnbDpeBatiment,
    bdnb_enriched_at: c.bdnbEnrichedAt,
    status: c.status,
    notes: c.notes,
  };
}
