// Faux backend local pour tests/resultats.spec.ts : API Supabase minimale
// (auth + tables dpe_search_query / dpe_candidate, en lecture et écriture,
// stockées en mémoire) et faux ADEME / BDNB (via redirect-external-fetch.cjs).
// BDNB : jamais appelée sans clic (POST /api/queries/[id]/enrich). Comportement par clé de bâtiment,
// scripté par les tests (POST /__bdnb {key, responses}) et compté (GET /__bdnb?prefix=).
const http = require('http');

const store = { dpe_search_query: new Map(), dpe_candidate: [] };
const bdnb = { counts: new Map(), scripts: new Map() };
const contact = { mails: [], sent: [], apiKeys: [], brevoStatus: 200, counterDown: false };
let seq = 0;

const query = (id, o = {}) => ({
  id, created_at: '2026-12-06T10:00:00Z', user_id: 'u1', code_postal: '13004', codes_postaux: ['13004'],
  etiquette_dpe: 'C', etiquette_ges: 'D', conso_ep_min: 148, conso_ep_max: 148, emission_ges_min: 32,
  emission_ges_max: 32, surface_min: null, surface_max: null, etage_min: null, etage_max: null,
  nb_lots_min: null, nb_lots_max: null, nb_niveau_max: null, annee_construction_max: null, annee_construction: null, date_dpe: null,
  chercher_tout_marseille: false, listing_url: null, listing_agence: null, listing_prix: null, notes: null, ...o,
});
const cand = (qid, i, o = {}) => ({
  id: `${qid}-c${i}`, query_id: qid, ademe_numero: `N${i}`, identifiant_ban: `k${i}`, adresse: 'ADRESSE',
  code_postal: '13004', latitude: 43.3, longitude: 5.39, conso_ep: 148, emission_ges: 32, surface_habitable: null,
  date_etablissement_dpe: null, date_visite_diagnostiqueur: null, date_reception_dpe: null,
  ademe_annee_construction: null, ademe_periode_construction: null, bdnb_annee_construction: null,
  bdnb_hauteur_moyenne: null, bdnb_surface_batie: null, bdnb_nb_lots: null, bdnb_nb_niveau: null,
  bdnb_dpe_batiment: null, bdnb_enriched_at: null, status: 'a_verifier', notes: null,
  created_at: `2026-12-06T10:0${i}:00Z`, ...o,
});

// --- Fixtures statiques (lecture seule) ---
const fixtures = {
  'q-etage-seul': {
    q: query('q-etage-seul', { etage_min: 0, etage_max: 0 }),
    cands: [cand('q-etage-seul', 1, { adresse: '1 RUE A 13004 MARSEILLE', identifiant_ban: 'a1', ademe_etage: 0 })],
  },
  // Cas réel Leboncoin (172 / 26, 4e) : trois DPE du 13004. Chave = DPE 2613E2507225L du 01/10/2026 (50,1 m², étage 0).
  // Mêmes candidats, avec (50 m² ±15 %) ou sans surface saisie.
  ...Object.fromEntries([['q-leboncoin-surface', { surface_min: 50 * 0.85, surface_max: 50 * 1.15, etage_min: 5, etage_max: 5 }], ['q-leboncoin-sans', {}]].map(([id, over]) => [id, {
    q: query(id, { conso_ep_min: 172, conso_ep_max: 172, emission_ges_min: 26, emission_ges_max: 26, ...over }),
    cands: [
      // Volontairement dans un ordre d'arrivée défavorable : Velten (2022), Chartreux (2023), Chave (2026).
      cand(id, 1, { adresse: '7 BOULEVARD VELTEN 13004 MARSEILLE', identifiant_ban: '13204_9700_00007', ademe_numero: '2213E0254634E', conso_ep: 172, emission_ges: 26, surface_habitable: 52.2, ademe_etage: 9, date_etablissement_dpe: '2022-02-08' }),
      cand(id, 2, { adresse: '170 AVENUE DES CHARTREUX 13004 MARSEILLE', identifiant_ban: '13204_1500_00170', ademe_numero: '2313E3661324T', conso_ep: 172, emission_ges: 26, surface_habitable: 67.6, ademe_etage: 0, date_etablissement_dpe: '2023-10-27' }),
      cand(id, 3, { adresse: '301 BOULEVARD CHAVE 13004 MARSEILLE', identifiant_ban: '13204_1900_00301', ademe_numero: '2613E2507225L', conso_ep: 172, emission_ges: 26, surface_habitable: 50.1, ademe_etage: 0, date_etablissement_dpe: '2026-10-01' }),
    ],
  }])),
  // Boisson : surface 86 ±15 %, année 1900, 3 niveaux max, 10 à 15 logements. Données BDNB présentes.
  'q-boisson': {
    q: query('q-boisson', {
      code_postal: '13004', conso_ep_min: 206, conso_ep_max: 206, emission_ges_min: 8, emission_ges_max: 8,
      surface_min: 86 * 0.85, surface_max: 86 * 1.15, nb_niveau_max: 3, nb_lots_min: 10, nb_lots_max: 15,
      annee_construction: 1900,
    }),
    cands: [
      cand('q-boisson', 1, {
        ademe_numero: '2613E1799295J', identifiant_ban: '13204_1262_00025', adresse: '25 BOULEVARD BOISSON 13004 MARSEILLE',
        conso_ep: 206, emission_ges: 8, surface_habitable: 85.9, date_etablissement_dpe: '2026-07-02',
        date_visite_diagnostiqueur: '2026-07-01', ademe_periode_construction: 'avant 1948',
        bdnb_annee_construction: 1900, bdnb_nb_niveau: 3, bdnb_nb_lots: 10, bdnb_enriched_at: '2026-12-06T10:00:00Z',
      }),
    ],
  },
  // Carte : 63000, 3 adresses localisées + 4 sans position exploitable (point du golfe de Guinée = adresse non géocodée,
  // (0, 0), hors de France, absente). Valeurs inventées.
  'q-carte-mixte': {
    q: query('q-carte-mixte', { code_postal: '63000', codes_postaux: ['63000'], conso_ep_min: 150, conso_ep_max: 150, emission_ges_min: 20, emission_ges_max: 20 }),
    cands: [
      cand('q-carte-mixte', 1, { adresse: '3 RUE DES TESTS 63000 CLERMONT-FERRAND', identifiant_ban: 'cm1', code_postal: '63000', latitude: 45.78, longitude: 3.08 }),
      cand('q-carte-mixte', 2, { adresse: '5 RUE DES TESTS 63000 CLERMONT-FERRAND', identifiant_ban: 'cm2', code_postal: '63000', latitude: 45.79, longitude: 3.09 }),
      cand('q-carte-mixte', 3, { adresse: '9 AVENUE DES ESSAIS 63000 CLERMONT-FERRAND', identifiant_ban: 'cm3', code_postal: '63000', latitude: 45.77, longitude: 3.1 }),
      cand('q-carte-mixte', 4, { adresse: 'RUE SANS POSITION 63000 CLERMONT-FERRAND', identifiant_ban: 'cm4', code_postal: '63000', latitude: -5.98385630920877, longitude: -1.363081210117898 }),
      cand('q-carte-mixte', 5, { adresse: 'RUE ZERO 63000 CLERMONT-FERRAND', identifiant_ban: 'cm5', code_postal: '63000', latitude: 0, longitude: 0 }),
      cand('q-carte-mixte', 6, { adresse: 'RUE LONDRES 63000 CLERMONT-FERRAND', identifiant_ban: 'cm6', code_postal: '63000', latitude: 51.5, longitude: -0.12 }),
      cand('q-carte-mixte', 7, { adresse: 'RUE ABSENTE 63000 CLERMONT-FERRAND', identifiant_ban: 'cm7', code_postal: '63000', latitude: null, longitude: null }),
    ],
  },
  // Finitions (valeurs inventées). Année saisie 1986 et DPE avec année exacte 1986 : la BDNB n'a rien à apporter.
  'q-annee-tranchee': {
    q: query('q-annee-tranchee', { code_postal: '63000', codes_postaux: ['63000'], annee_construction: 1986 }),
    cands: [cand('q-annee-tranchee', 1, { adresse: '12 RUE DES ESSAIS 63000 CLERMONT-FERRAND', identifiant_ban: '63113_0123_00012', code_postal: '63000', ademe_annee_construction: 1986 })],
  },
  // Année saisie, DPE qui ne donne qu'une période : l'année reste à vérifier, la BDNB peut aider.
  'q-annee-periode': {
    q: query('q-annee-periode', { code_postal: '63000', codes_postaux: ['63000'], annee_construction: 1986 }),
    cands: [cand('q-annee-periode', 1, { adresse: '12 RUE DES ESSAIS 63000 CLERMONT-FERRAND', identifiant_ban: '63113_0123_00012', code_postal: '63000', ademe_periode_construction: '1975-1988' })],
  },
  // Un seul critère masculin : « applique-le ».
  'q-niveaux-seul': {
    q: query('q-niveaux-seul', { code_postal: '63000', codes_postaux: ['63000'], nb_niveau_max: 4 }),
    cands: [cand('q-niveaux-seul', 1, { adresse: '12 RUE DES ESSAIS 63000 CLERMONT-FERRAND', identifiant_ban: '63113_0123_00012', code_postal: '63000' })],
  },
  // Transparence « surface seule » (valeurs inventées) : surface annoncée 74 m², conso 148 / GES 32.
  // Clermont : un seul candidat à ±2 %, trois autres à moins de 8 %, un à 20 % (contredit).
  ...Object.fromEntries([
    ['q-surface-clermont', [75, 77, 79, 70, 89]],
    ['q-surface-lyon', [75, 77]],
    ['q-surface-ambert', [75, 89]],
  ].map(([id, surfaces]) => [id, {
    q: query(id, { code_postal: '63000', codes_postaux: ['63000'], surface_min: 74, surface_max: 74 }),
    cands: surfaces.map((m2, i) => cand(id, i + 1, {
      adresse: `${i + 1} RUE DES ESSAIS 63000 CLERMONT-FERRAND`, identifiant_ban: `${id}-${i + 1}`, code_postal: '63000',
      latitude: 45.78 + i / 100, longitude: 3.08, surface_habitable: m2,
    })),
  }])),
  // Surface seule, année saisie 1986 mais le DPE ne donne qu'une période : l'année ne peut pas être vérifiée.
  'q-surface-periode': {
    q: query('q-surface-periode', { code_postal: '63000', codes_postaux: ['63000'], surface_min: 74, surface_max: 74, annee_construction: 1986 }),
    cands: [cand('q-surface-periode', 1, { adresse: '1 RUE DES ESSAIS 63000 CLERMONT-FERRAND', identifiant_ban: 'sp1', code_postal: '63000', surface_habitable: 75, ademe_periode_construction: '1975-1988' })],
  },
  // Année confirmée (BDNB) en plus de la surface : jamais « surface seule ».
  'q-surface-annee': {
    q: query('q-surface-annee', { code_postal: '63000', codes_postaux: ['63000'], surface_min: 74, surface_max: 74, annee_construction: 1900 }),
    cands: [
      cand('q-surface-annee', 1, { adresse: '1 RUE DES ESSAIS 63000 CLERMONT-FERRAND', identifiant_ban: 'sa1', code_postal: '63000', surface_habitable: 75, bdnb_annee_construction: 1900, bdnb_enriched_at: '2026-12-06T10:00:00Z' }),
      cand('q-surface-annee', 2, { adresse: '2 RUE DES ESSAIS 63000 CLERMONT-FERRAND', identifiant_ban: 'sa2', code_postal: '63000', latitude: 45.79, surface_habitable: 77 }),
    ],
  },
  // Carte : aucun candidat localisable → carte centrée sur la commune (faux BAN), jamais sur l'Europe.
  'q-carte-aucune': {
    q: query('q-carte-aucune', { code_postal: '63000', codes_postaux: ['63000'], conso_ep_min: 150, conso_ep_max: 150, emission_ges_min: 20, emission_ges_max: 20 }),
    cands: [
      cand('q-carte-aucune', 1, { adresse: 'RUE SANS POSITION 63000 CLERMONT-FERRAND', identifiant_ban: 'ca1', code_postal: '63000', latitude: -5.98385630920877, longitude: -1.363081210117898 }),
      cand('q-carte-aucune', 2, { adresse: 'RUE ZERO 63000 CLERMONT-FERRAND', identifiant_ban: 'ca2', code_postal: '63000', latitude: 0, longitude: 0 }),
    ],
  },
  // Carte : aucun candidat localisable et commune introuvable → France entière.
  'q-carte-france': {
    q: query('q-carte-france', { code_postal: '99999', codes_postaux: ['99999'], conso_ep_min: 150, conso_ep_max: 150, emission_ges_min: 20, emission_ges_max: 20 }),
    cands: [cand('q-carte-france', 1, { adresse: 'RUE SANS POSITION 99999 NULLE-PART', identifiant_ban: 'cf1', code_postal: '99999', latitude: 0, longitude: 0 })],
  },
  // Outre-mer (valeurs et adresses inventées) : encart, pas d'affinage BDNB, carte remplacée par une phrase quand aucune position valide.
  'q-om-resultats': {
    q: query('q-om-resultats', { code_postal: '97200', codes_postaux: ['97200'], conso_ep_min: 150, conso_ep_max: 150, emission_ges_min: 20, emission_ges_max: 20 }),
    cands: [cand('q-om-resultats', 1, { adresse: '1 RUE DES TESTS 97200 COMMUNE-TEST', identifiant_ban: '97209_0001_00001', code_postal: '97200', latitude: 6.04, longitude: 2.47 })],
  },
  'q-om-vide': {
    q: query('q-om-vide', { code_postal: '97400', codes_postaux: ['97400'], conso_ep_min: 150, conso_ep_max: 150, emission_ges_min: 20, emission_ges_max: 20 }),
    cands: [],
  },
  // Ancienne recherche enregistrée AVEC un prix affiché (colonne listing_prix, plus remplie aujourd'hui).
  'q-ancien-prix': {
    q: query('q-ancien-prix', { listing_prix: 154000, listing_agence: 'Agence Test', conso_ep_min: 206, conso_ep_max: 206, emission_ges_min: 8, emission_ges_max: 8 }),
    cands: [cand('q-ancien-prix', 1, { adresse: '25 BOULEVARD BOISSON 13004 MARSEILLE', identifiant_ban: '13204_1262_00025', conso_ep: 206, emission_ges: 8 })],
  },
  // Ancienne recherche : annee_construction_max (« construit avant 1955 ») renseignée, annee_construction absente.
  // Le bâtiment (BDNB 1900) contredirait 1955 si la valeur était lue comme une année à ±1 an.
  'q-ancienne': {
    q: query('q-ancienne', {
      code_postal: '13004', conso_ep_min: 206, conso_ep_max: 206, surface_min: 86 * 0.85, surface_max: 86 * 1.15,
      annee_construction_max: 1955,
    }),
    cands: [
      cand('q-ancienne', 1, {
        ademe_numero: '2613E1799295J', identifiant_ban: '13204_1262_00025', adresse: '25 BOULEVARD BOISSON 13004 MARSEILLE',
        conso_ep: 206, emission_ges: 8, surface_habitable: 85.9, bdnb_annee_construction: 1900,
        bdnb_enriched_at: '2026-12-06T10:00:00Z',
      }),
    ],
  },
};

// --- Faux ADEME (réponses selon la signature demandée) ---
const ademe = (o) => ({
  numero_dpe: 'X', identifiant_ban: 'k', adresse_ban: 'A', code_postal_ban: '13004', code_insee_ban: '13204',
  etiquette_dpe: 'C', etiquette_ges: 'D', conso_5_usages_par_m2_ep: 148, emission_ges_5_usages_par_m2: 32,
  surface_habitable_logement: 60, type_batiment: 'appartement', numero_etage_appartement: 0,
  _geopoint: '43.30,5.39', ...o,
});
// Maisons (type_batiment « maison », sans étage) : signature 137 / 21, utilisée par les tests du parcours France entière.
const ADEME_MAISON = [
  ademe({ numero_dpe: '2613EMAI0001A', identifiant_ban: '13204_MAI_00003', adresse_ban: '3 Rue de la maison 13004 Marseille', conso_5_usages_par_m2_ep: 137, emission_ges_5_usages_par_m2: 21, type_batiment: 'maison', surface_habitable_logement: 112, numero_etage_appartement: undefined, _geopoint: '43.3040,5.4010' }),
  ademe({ numero_dpe: '2613EMAI0002B', identifiant_ban: '13204_MAI_00007', adresse_ban: '7 Rue de la maison 13004 Marseille', conso_5_usages_par_m2_ep: 137, emission_ges_5_usages_par_m2: 21, type_batiment: 'maison', surface_habitable_logement: 96, numero_etage_appartement: undefined, _geopoint: '43.3045,5.4015' }),
];
// Recherche élargie et consommation recalculée : valeurs entièrement synthétiques.
//   311 / 13 : un bien enregistré comme appartement, un DPE d'immeuble de 90 m² et un de 2 000 m² ; aucune « maison ».
//   230 / 7 ou 170 / 7 : ligne tout électrique stockée à 190 (coefficient 1,9), retrouvée après recalcul (2,3 ou 1,7).
const elargi = (o) => ademe({ conso_5_usages_par_m2_ep: 311, emission_ges_5_usages_par_m2: 13, ...o });
const ADEME_ELARGI = [
  elargi({ numero_dpe: '2600ESYN0001A', identifiant_ban: '13204_SYN_00001', adresse_ban: '1 Rue synthetique 13004 Marseille', type_batiment: 'appartement', surface_habitable_logement: 88, _geopoint: '43.3060,5.4060' }),
  elargi({ numero_dpe: '2600ESYN0002B', identifiant_ban: '13204_SYN_00002', adresse_ban: '2 Rue synthetique 13004 Marseille', type_batiment: 'immeuble', surface_habitable_logement: undefined, surface_habitable_immeuble: 90, _geopoint: '43.3061,5.4061' }),
  elargi({ numero_dpe: '2600ESYN0003C', identifiant_ban: '13204_SYN_00003', adresse_ban: '3 Rue synthetique 13004 Marseille', type_batiment: 'immeuble', surface_habitable_logement: undefined, surface_habitable_immeuble: 2000, _geopoint: '43.3062,5.4062' }),
  ademe({ numero_dpe: '2600ESYN0004D', identifiant_ban: '13204_SYN_00004', adresse_ban: '4 Rue synthetique 13004 Marseille', conso_5_usages_par_m2_ep: 190, emission_ges_5_usages_par_m2: 7, surface_habitable_logement: 50, date_etablissement_dpe: '2026-03-01',
    conso_5_usages_ep: 9500, conso_5_usages_ef: 5000, type_energie_n1: 'Électricité', conso_5_usages_ef_energie_n1: 5000, _geopoint: '43.3063,5.4063' }),
];
const ADEME_BIENICI = [
  // Deux DPE du même logement (Impasse Fissiaux) + 3 autres ; 2 diagnostics Clemenceau (76,9 m²) écartés par la surface.
  ademe({ numero_dpe: '2113E0772401G', identifiant_ban: '13204_4041_00009', adresse_ban: '9 Boulevard Georges Clemenceau 13004 Marseille', surface_habitable_logement: 76.9, date_etablissement_dpe: '2021-11-25', date_visite_diagnostiqueur: '2021-11-24', date_reception_dpe: '2021-11-25', annee_construction: 1947, periode_construction: 'avant 1948', _geopoint: '43.30124,5.39761' }),
  ademe({ numero_dpe: '2113E0771136P', identifiant_ban: '13204_4041_00009', adresse_ban: '9 Boulevard Georges Clemenceau 13004 Marseille', surface_habitable_logement: 76.9, date_etablissement_dpe: '2021-11-25', date_visite_diagnostiqueur: '2021-11-24', date_reception_dpe: '2021-11-25', annee_construction: 1947, periode_construction: 'avant 1948', _geopoint: '43.30124,5.39761' }),
  ademe({ numero_dpe: '2613E0458551H', identifiant_ban: '13204_3495', adresse_ban: 'Impasse fissiaux 13004 Marseille', surface_habitable_logement: 63.1, surface_habitable_immeuble: 10257, date_etablissement_dpe: '2026-02-17', date_visite_diagnostiqueur: '2025-08-27', date_reception_dpe: '2026-02-17', periode_construction: '1948-1974', _geopoint: '43.302314,5.396102' }),
  ademe({ numero_dpe: '2613E0458515X', identifiant_ban: '13204_3495', adresse_ban: 'Impasse fissiaux 13004 Marseille', surface_habitable_logement: 63.1, surface_habitable_immeuble: 10257, date_etablissement_dpe: '2026-02-17', date_visite_diagnostiqueur: '2025-08-27', date_reception_dpe: '2026-02-17', periode_construction: '1948-1974', _geopoint: '43.302314,5.396102' }),
  ademe({ numero_dpe: '2513E2344791Y', identifiant_ban: '13204_8167', adresse_ban: 'Boulevard de roux prolonge 13004 Marseille', surface_habitable_logement: 52.3, date_etablissement_dpe: '2025-07-16', date_visite_diagnostiqueur: '2025-07-15', date_reception_dpe: '2025-07-16', annee_construction: 1957, periode_construction: '1948-1974', _geopoint: '43.308535,5.408798' }),
  ademe({ numero_dpe: '2613E2488625B', identifiant_ban: '13204_3015_00014', adresse_ban: '14 Rue edouard deiss 13004 Marseille', surface_habitable_logement: 60.9, date_etablissement_dpe: '2026-09-29', date_reception_dpe: '2026-09-29', periode_construction: '1948-1974', _geopoint: '43.311661,5.402175' }),
];
// Cas « marge de lecture » (annonce Bien'ici 148 / 32, 54,98 m², visite le 19/05/2026, 1950, RDC, gaz individuel) :
// le vrai DPE 2613E1359986W (39 rue Émile Duclaux, 13004) est à 148,9 / 32,1 — l'annonce TRONQUE — surface 51,2
// (6,9 % d'écart : « proche »), établi le 20/05, visite le 19/05, année 1920. Il était hors de l'ancienne fenêtre ±0,5.
// Trois voisines : 148,99 (dans la fenêtre), 149,0 (borne haute EXCLUE : jamais remontée), 147,5 / 31,5 (borne basse
// incluse) mais surface 60,1 m² (9,3 % : contredite).
// Toutes dans le 4e (13204) : remontées par une recherche « 13004 seul » comme par « Tout Marseille ».
const ADEME_DUCLAUX = [
  ademe({ numero_dpe: '2613E1359986W', identifiant_ban: '13204_2400_00039', adresse_ban: '39 Rue emile duclaux 13004 Marseille', conso_5_usages_par_m2_ep: 148.9, emission_ges_5_usages_par_m2: 32.1, surface_habitable_logement: 51.2, conso_5_usages_ef: 7415.4, date_etablissement_dpe: '2026-05-20', date_visite_diagnostiqueur: '2026-05-19', date_reception_dpe: '2026-05-20', annee_construction: 1920, periode_construction: 'avant 1948', numero_etage_appartement: 0, _geopoint: '43.3003,5.4009' }),
  ademe({ numero_dpe: '2613E1359987X', identifiant_ban: '13204_2401_00012', adresse_ban: '12 Rue voisine haute 13004 Marseille', conso_5_usages_par_m2_ep: 148.99, emission_ges_5_usages_par_m2: 32, surface_habitable_logement: 54.9, date_etablissement_dpe: '2025-11-03', date_visite_diagnostiqueur: '2025-11-03', date_reception_dpe: '2025-11-03', periode_construction: '1948-1974', numero_etage_appartement: 0, _geopoint: '43.3010,5.4020' }),
  ademe({ numero_dpe: '2613E1359988Y', identifiant_ban: '13204_2402_00007', adresse_ban: '7 Rue voisine exclue 13004 Marseille', conso_5_usages_par_m2_ep: 149, emission_ges_5_usages_par_m2: 32, surface_habitable_logement: 55, date_etablissement_dpe: '2026-05-19', date_visite_diagnostiqueur: '2026-05-19', date_reception_dpe: '2026-05-19', periode_construction: '1948-1974', numero_etage_appartement: 0, _geopoint: '43.3020,5.4030' }),
  ademe({ numero_dpe: '2613E1359989Z', identifiant_ban: '13204_2403_00021', adresse_ban: '21 Rue voisine basse 13004 Marseille', conso_5_usages_par_m2_ep: 147.5, emission_ges_5_usages_par_m2: 31.5, surface_habitable_logement: 60.1, date_etablissement_dpe: '2026-05-19', date_visite_diagnostiqueur: '2026-05-19', date_reception_dpe: '2026-05-19', periode_construction: '1948-1974', numero_etage_appartement: 0, _geopoint: '43.3030,5.4040' }),
];
// DPE d'immeuble (conso 150 / GES 33, recherche « tout Marseille », surface 55 m², année 1950) : un diagnostic de l'immeuble
// entier (type_batiment « immeuble », seule surface_habitable_immeuble renseignée : 480 m²) à l'année juste, et un vrai logement
// de 55 m² à l'année juste. Le premier ne doit être ni contredit par sa surface, ni « Très probable » sans date confirmée.
const ADEME_IMMEUBLE = [
  ademe({ numero_dpe: '2613EIMM0001A', identifiant_ban: '13204_IMM_00003', adresse_ban: '3 Rue de l immeuble 13004 Marseille', conso_5_usages_par_m2_ep: 150, emission_ges_5_usages_par_m2: 33, type_batiment: 'immeuble', surface_habitable_logement: undefined, surface_habitable_immeuble: 480, annee_construction: 1950, date_etablissement_dpe: '2026-05-19', numero_etage_appartement: undefined, _geopoint: '43.3301,5.4101' }),
  ademe({ numero_dpe: '2613EIMM0003C', identifiant_ban: '13204_IMM_00005', adresse_ban: '5 Rue de l immeuble zero 13004 Marseille', conso_5_usages_par_m2_ep: 150, emission_ges_5_usages_par_m2: 33, type_batiment: 'immeuble', surface_habitable_logement: undefined, surface_habitable_immeuble: 2859.3, annee_construction: 1950, date_etablissement_dpe: '2026-05-19', numero_etage_appartement: 0, _geopoint: '43.3305,5.4105' }),
  ademe({ numero_dpe: '2613EIMM0002B', identifiant_ban: '13204_IMM_00009', adresse_ban: '9 Rue du logement 13004 Marseille', conso_5_usages_par_m2_ep: 150, emission_ges_5_usages_par_m2: 33, surface_habitable_logement: 55, annee_construction: 1950, date_etablissement_dpe: '2026-03-02', _geopoint: '43.3311,5.4111' }),
];
// Année (bandes précise / période) : lignes à l'année du DPE connue, recherche « année 1950 », surface 55 m².
//   141/29 : 5 adresses dont SEULE l'année (1920) est contredite -> plafond « Possible » (> 3 : titre « N adresses possibles »).
//   142/30 : 3 adresses à l'année juste (1950, « Très probable ») + 5 à l'année 1920 (« Possible ») : les 3 restent « Très probable ».
//   143/31 : 3 adresses dont la surface (47 m²) ET l'année (1920) sont contredites : « Peu probable », sous-titre « aucune ne correspond ».
//   144/32 : 4 adresses à l'année juste + 5 à l'année 1920 : plus de 3 « Très probable » -> toutes « Possible » (9).
//   145/33 : années proches (1953 précise ; période « avant 1948 » = 3 ans) : « Possible », « année proche ».
const anneeLignes = (tag, conso, ges, n, annee, surface = 55, periode, offset = 0) => Array.from({ length: n }, (_, i) =>
  ademe({
    numero_dpe: `2613EA${tag}${String(offset + i).padStart(4, '0')}Q`, identifiant_ban: `13204_A${tag}${String(offset + i).padStart(2, '0')}_00001`,
    adresse_ban: `${offset + i + 1} Rue annee ${tag}${offset + i + 1} 13004 Marseille`, conso_5_usages_par_m2_ep: conso, emission_ges_5_usages_par_m2: ges,
    surface_habitable_logement: surface, annee_construction: annee, periode_construction: periode, _geopoint: `43.32${tag === 'a' ? 1 : 2}${String(offset + i).padStart(2, '0')},5.41${offset + i}`,
  })
);
const ADEME_ANNEE = [
  ...anneeLignes('1', 141, 29, 5, 1920),
  ...anneeLignes('2', 142, 30, 3, 1950), ...anneeLignes('2', 142, 30, 5, 1920, 55, undefined, 3),
  ...anneeLignes('3', 143, 31, 3, 1920, 47),
  ...anneeLignes('4', 144, 32, 4, 1950), ...anneeLignes('4', 144, 32, 5, 1920, 55, undefined, 4),
  ...anneeLignes('5', 145, 33, 1, 1953), ...anneeLignes('5', 145, 33, 1, undefined, 55, 'avant 1948', 1),
];
// Données du bâtiment à la demande (BDNB) : une signature (conso) et des clés de bâtiment PROPRES à chaque scénario,
// pour que les compteurs et les réponses scriptées (POST /__bdnb) ne se mélangent pas entre tests parallèles.
const bdnbLigne = (conso, tag, i, surface = 55, extra = {}) => ademe({
  numero_dpe: `2613EB${conso}${tag}${i}`, identifiant_ban: `13204_${tag}${i}_00001`, adresse_ban: `${i + 1} Rue bdnb ${tag}${i} 13004 Marseille`,
  conso_5_usages_par_m2_ep: conso, emission_ges_5_usages_par_m2: 21, surface_habitable_logement: surface, _geopoint: `43.34${i},5.43${i}`, ...extra,
});
const ADEME_BDNB = [
  // 163 : classement. Deux logements à la bonne surface, sans année dans le DPE ; la BDNB (scriptée) dit 1900 pour le premier
  // (arrivé en tête : numéro plus petit) et 1950 pour le second : l'année saisie (1950) les départage APRÈS le clic seulement.
  bdnbLigne(163, 'CLA', 1), bdnbLigne(163, 'CLA', 2),
  // 164 : échec 504 puis succès ; 165 : 429 puis succès ; 166 : 429 persistant ; 167 : « Voir le bâtiment » en échec ;
  // 168 : bâtiment absent de la BDNB (réponse vide) ; 169 : adresse sans numéro de voie.
  bdnbLigne(164, 'ERR', 1), bdnbLigne(165, 'RLM', 1), bdnbLigne(166, 'RLP', 1), bdnbLigne(167, 'CRT', 1), bdnbLigne(168, 'ABS', 1),
  // 179 : refus 4xx de la BDNB (clé RJT) = « pas de données de bâtiment », pas une panne.
  bdnbLigne(179, 'RJT', 1),
  // 175-178 : reprise des infos de bâtiment d'une recherche à l'autre (RPR : 3 bâtiments, le 3e seulement à 90 m² ; RPS : classement ;
  // RPQ : isolation entre utilisateurs ; RPA : « absent » repris, échec jamais repris).
  bdnbLigne(175, 'RPR', 1), bdnbLigne(175, 'RPR', 2), bdnbLigne(175, 'RPR', 3, 90),
  bdnbLigne(176, 'RPS', 1), bdnbLigne(176, 'RPS', 2),
  bdnbLigne(177, 'RPQ', 1),
  bdnbLigne(178, 'RPA', 1), bdnbLigne(178, 'RPA', 2),
  // 180 : regroupement des clés en lots (6 bâtiments = un lot de 5 et un lot de 1), échec d'un lot.
  ...[1, 2, 3, 4, 5, 6].map((i) => bdnbLigne(180, 'LOT', i)),
  ademe({ numero_dpe: '2613EB169NUM1', identifiant_ban: '13204_3496', adresse_ban: 'Rue sans numero 13004 Marseille', conso_5_usages_par_m2_ep: 169, emission_ges_5_usages_par_m2: 21, surface_habitable_logement: 55, _geopoint: '43.3501,5.4401' }),
];
// Cas SeLoger : conso 172, GES 26, surface 50 m², tout Marseille. Les DPE indiquent l'étage 0
// (Chave, Tyrans) ou pas d'étage du tout (Bonnefoy) : aucun n'est au 5e étage saisi par l'utilisateur.
const ADEME_SELOGER = [
  ademe({ numero_dpe: '2613E1000001A', identifiant_ban: '13204_1900_00301', adresse_ban: '301 Boulevard chave 13004 Marseille', conso_5_usages_par_m2_ep: 172, emission_ges_5_usages_par_m2: 26, surface_habitable_logement: 50.1, numero_etage_appartement: 0, _geopoint: '43.3010,5.4040' }),
  ademe({ numero_dpe: '2613E1000002B', identifiant_ban: '13204_9100_00019', adresse_ban: '19 Rue des tyrans 13007 Marseille', code_postal_ban: '13007', conso_5_usages_par_m2_ep: 172, emission_ges_5_usages_par_m2: 26, surface_habitable_logement: 51.9, numero_etage_appartement: 0, _geopoint: '43.2870,5.3660' }),
  ademe({ numero_dpe: '2613E1000003C', identifiant_ban: '13204_700_00007', adresse_ban: '7 Rue bonnefoy 13006 Marseille', code_postal_ban: '13006', conso_5_usages_par_m2_ep: 172, emission_ges_5_usages_par_m2: 26, surface_habitable_logement: 49.5, numero_etage_appartement: undefined, _geopoint: '43.2900,5.3800' }),
];
// Fenêtre de lecture [n − 0,5 ; n + 1,0[ : conso stockée en décimales, annonce arrondie OU tronquée. 171,6 (arrondi 172),
// 171,5 (limite basse incluse) et 172,6 (tronqué 172) doivent apparaître, 173,0 (borne haute EXCLUE) jamais
// (le faux ADEME filtre comme le vrai).
ADEME_SELOGER.push(
  ademe({ numero_dpe: '2613E1000004D', identifiant_ban: '13204_5200_00012', adresse_ban: '12 Rue arrondie 13005 Marseille', code_postal_ban: '13005', conso_5_usages_par_m2_ep: 171.6, emission_ges_5_usages_par_m2: 26, surface_habitable_logement: 50.3, numero_etage_appartement: 5, _geopoint: '43.2920,5.3900' }),
  ademe({ numero_dpe: '2613E1000005E', identifiant_ban: '13204_5300_00003', adresse_ban: '3 Rue limite 13005 Marseille', code_postal_ban: '13005', conso_5_usages_par_m2_ep: 171.5, emission_ges_5_usages_par_m2: 25.5, surface_habitable_logement: 49.9, numero_etage_appartement: 2, _geopoint: '43.2930,5.3910' }),
  ademe({ numero_dpe: '2613E1000007G', identifiant_ban: '13204_5500_00005', adresse_ban: '5 Rue tronquee 13005 Marseille', code_postal_ban: '13005', conso_5_usages_par_m2_ep: 172.6, emission_ges_5_usages_par_m2: 26, surface_habitable_logement: 50, numero_etage_appartement: 2, _geopoint: '43.2945,5.3925' }),
  ademe({ numero_dpe: '2613E1000006F', identifiant_ban: '13204_5400_00009', adresse_ban: '9 Rue trop loin 13005 Marseille', code_postal_ban: '13005', conso_5_usages_par_m2_ep: 173, emission_ges_5_usages_par_m2: 26, surface_habitable_logement: 50, numero_etage_appartement: 2, _geopoint: '43.2940,5.3920' })
);
// Cas Figaro 177/29 (tout Marseille) : une ligne exacte, une arrondie (176,6).
const ADEME_FIGARO = [
  ademe({ numero_dpe: '2613E2000001A', identifiant_ban: '13204_6100_00021', adresse_ban: '21 Avenue du prado 13006 Marseille', code_postal_ban: '13006', conso_5_usages_par_m2_ep: 177, emission_ges_5_usages_par_m2: 29, surface_habitable_logement: 64, numero_etage_appartement: 3, _geopoint: '43.2800,5.3900' }),
  ademe({ numero_dpe: '2613E2000002B', identifiant_ban: '13204_6200_00008', adresse_ban: '8 Rue paradis 13001 Marseille', code_postal_ban: '13001', conso_5_usages_par_m2_ep: 176.6, emission_ges_5_usages_par_m2: 29, surface_habitable_logement: 64.4, numero_etage_appartement: 3, _geopoint: '43.2950,5.3780' }),
];
// Plus de 100 adresses : 130 logements distincts ; les 3 meilleurs (surface à ±2 % de 60 m²) arrivent EN DERNIER
// dans l'ordre ADEME, pour prouver que la limite s'applique après le classement.
const ADEME_BEAUCOUP = Array.from({ length: 130 }, (_, i) => {
  const best = i >= 127;
  return ademe({
    numero_dpe: `2613E3${String(i).padStart(6, '0')}Z`, identifiant_ban: `13204_8${String(i).padStart(3, '0')}_00001`,
    adresse_ban: `${i + 1} Rue de la masse ${i + 1} 13003 Marseille`, code_postal_ban: '13003',
    conso_5_usages_par_m2_ep: 199, emission_ges_5_usages_par_m2: 20,
    surface_habitable_logement: best ? 60 + (i - 127) * 0.2 : 51.5 + (i % 7) * 0.5, // 51,5 à 54,5 m² : à plus de 8 % de 60 (« contredite » : > 55,2), dans la fenêtre ±15 %
    _geopoint: `43.${30000 + i * 7},5.${40000 + i * 11}`,
  });
});
// Règle d'unicité : 38 adresses (conso 150 / GES 30), dont 6 à la bonne surface (55 m²) -> plus de 3 « Très probable »
// possibles, donc toutes « Possible » ; les 32 autres ont une surface contredite (« Peu probable »).
const ADEME_38 = Array.from({ length: 38 }, (_, i) =>
  ademe({
    numero_dpe: `2613E4${String(i).padStart(6, '0')}Y`, identifiant_ban: `13204_9${String(i).padStart(3, '0')}_00001`,
    adresse_ban: `${i + 1} Rue du test ${i + 1} 13004 Marseille`, conso_5_usages_par_m2_ep: 150, emission_ges_5_usages_par_m2: 30,
    surface_habitable_logement: i < 6 ? 54.9 + i * 0.2 : i % 2 ? 47 + (i % 7) * 0.5 : 60.5 + (i % 5) * 0.5, // 47-50 / 60,5-62,5 : à plus de 8 % de 55 (« contredite »)
    _geopoint: `43.${30000 + i * 5},5.${39000 + i * 9}`,
  })
);
// Exactement 3 adresses à la bonne surface : « Très probable » conservé.
const ADEME_3 = [0, 1, 2].map((i) =>
  ademe({
    numero_dpe: `2613E5${i}00000X`, identifiant_ban: `13204_7${i}00_00004`, adresse_ban: `${i + 4} Rue des trois 13004 Marseille`,
    conso_5_usages_par_m2_ep: 160, emission_ges_5_usages_par_m2: 22, surface_habitable_logement: 55 + i * 0.3,
    _geopoint: `43.31${i}00,5.40${i}00`,
  })
);
// Six adresses à la bonne surface (55 m²) réparties sur trois arrondissements (conso 188 / GES 27) : toutes
// « Très probable » avant la règle d'unicité, donc « Possible » après (plus de 3), arrondissements différents.
const ADEME_MIXTE = [['13001', 'Rue de la mixte', 1], ['13001', 'Rue de la mixte', 2], ['13006', 'Avenue de la mixte', 3], ['13006', 'Avenue de la mixte', 4], ['13008', 'Boulevard de la mixte', 5], ['13008', 'Boulevard de la mixte', 6]].map(([cp, voie, n], i) =>
  ademe({
    numero_dpe: `2613E7${String(i).padStart(6, '0')}M`, identifiant_ban: `132${cp.slice(3)}_9${i}00_0000${n}`, adresse_ban: `${n} ${voie} ${cp} Marseille`,
    code_postal_ban: cp, conso_5_usages_par_m2_ep: 188, emission_ges_5_usages_par_m2: 27, surface_habitable_logement: 55 + i * 0.1,
    _geopoint: `43.${28000 + i * 300},5.${37000 + i * 500}`,
  })
);
// Titre des résultats : 100 adresses réparties sur 3 arrondissements (70 dans le 4e, 20 dans le 5e, 10 dans le 1er).
// `repartition(conso, ges, surface(i), codePostal(i))` : surface en m², arrondissement par rang.
const repartition = (conso, ges, surface, cpOf, tag) => Array.from({ length: 100 }, (_, i) => {
  const cp = cpOf(i);
  return ademe({
    numero_dpe: `2613E${tag}${String(i).padStart(6, '0')}T`, identifiant_ban: `132${cp.slice(3)}_${tag}${String(i).padStart(3, '0')}_00001`,
    adresse_ban: `${i + 1} Rue reparti ${tag} ${i + 1} ${cp} Marseille`, code_postal_ban: cp, conso_5_usages_par_m2_ep: conso, emission_ges_5_usages_par_m2: ges,
    surface_habitable_logement: surface(i), _geopoint: `43.${28000 + i * 11},5.${37000 + i * 13}`,
  });
});
const cp702010 = (i) => (i < 70 ? '13004' : i < 90 ? '13005' : '13001');
// 181/33 : 2 adresses à la bonne surface (55 m²), le reste en dessous de la tolérance basse pour 21 d'entre elles -> 79 résultats.
const ADEME_79 = repartition(181, 33, (i) => (i < 2 ? 55 : (i % 9) < 2 ? 45 + (i % 9) * 0.5 : 46.8 + ((i % 9) - 2) * 0.5), cp702010, '8A'); // hors ±2 % ET à plus de 8 % de 55 (≤ 50,6)
// 182/33 : 100 résultats, 24 à la bonne surface une fois la tolérance appliquée (« Possible »).
const ADEME_REPARTI = repartition(182, 33, (i) => (i < 2 ? 55 : (i % 9) <= 6 ? 48 + (i % 9) * 0.4 : 54.3 + ((i % 9) - 7) * 0.9), cp702010, '8B'); // 48-50,4 : à plus de 8 % de 55 ; 54,3 et 55,2 : confirmées
// 183/34 : 100 adresses à la bonne surface, 91 dans le 4e et 9 dans le 5e (seuil des 90 %).
const ADEME_91 = repartition(183, 34, () => 55, (i) => (i < 91 ? '13004' : '13005'), '8C');
// Adresse sans numéro de voie (« Avenue rampal ») : titre « (numéro non précisé) », position approximative.
const ADEME_SANSNUM = [
  ademe({ numero_dpe: '2613E6000001W', identifiant_ban: '13204_7000', adresse_ban: 'Avenue rampal 13004 Marseille', conso_5_usages_par_m2_ep: 170, emission_ges_5_usages_par_m2: 24, surface_habitable_logement: 55, _geopoint: '43.3100,5.4000' }),
  ademe({ numero_dpe: '2613E6000002V', identifiant_ban: '13204_7100_00002', adresse_ban: '2 Rue avec numero 13004 Marseille', conso_5_usages_par_m2_ep: 170, emission_ges_5_usages_par_m2: 24, surface_habitable_logement: 55, _geopoint: '43.3110,5.4010' }),
];
const ADEME_BOISSON = [
  ademe({ numero_dpe: '2613E1799295J', identifiant_ban: '13204_1262_00025', adresse_ban: '25 Boulevard boisson 13004 Marseille', conso_5_usages_par_m2_ep: 206, emission_ges_5_usages_par_m2: 8, surface_habitable_logement: 85.9, date_etablissement_dpe: '2026-07-02', date_visite_diagnostiqueur: '2026-07-01', date_reception_dpe: '2026-07-02', periode_construction: 'avant 1948', _geopoint: '43.30,5.40' }),
];

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(body === undefined ? '' : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data ? JSON.parse(data) : null));
  });
}


// --- Faux compteurs (quotas) : mêmes fonctions RPC que supabase/migrations/20261219_quotas.sql (réservation atomique, remboursement,
// lecture), avec une horloge SIMULÉE (`clock`) : la période (mois civil à Paris, heure, minute) est calculée ici, comme la base le fait.
const quota = { counters: new Map(), clock: null, down: false, absent: false, downPortee: null, calls: [] };
const quotaNow = () => (quota.clock ? new Date(quota.clock) : new Date());
function paris(d) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).map((x) => [x.type, x.value])
  );
  return p;
}
function periodeDe(gran, d) {
  const p = paris(d);
  return { mois: `${p.year}-${p.month}`, jour: `${p.year}-${p.month}-${p.day}`, heure: `${p.year}-${p.month}-${p.day}T${p.hour}`, minute: `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`, tout: 'all' }[gran];
}
function minuitParis(y, m, dd) {
  for (const h of [2, 1]) {
    const c = new Date(Date.UTC(y, m - 1, dd) - h * 3600e3);
    const p = paris(c);
    if (Number(p.day) === dd && p.hour === '00') return c;
  }
  return new Date(Date.UTC(y, m - 1, dd));
}
function finDe(gran, d) {
  if (gran === 'tout') return null;
  if (gran === 'minute') return new Date(Math.floor(d.getTime() / 60000) * 60000 + 60000);
  if (gran === 'heure') return new Date(Math.floor(d.getTime() / 3600000) * 3600000 + 3600000);
  const p = paris(d);
  if (gran === 'jour') { const n = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) + 1)); return minuitParis(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate()); }
  const mo = Number(p.month) === 12 ? [Number(p.year) + 1, 1] : [Number(p.year), Number(p.month) + 1];
  return minuitParis(mo[0], mo[1], 1);
}
function quotaMeta(gran) {
  const d = quotaNow();
  const fin = finDe(gran, d);
  return { periode: periodeDe(gran, d), renouvellement: fin ? fin.toISOString() : null, reessayer_dans: fin ? Math.max(1, Math.ceil((fin - d) / 1000)) : null };
}
const quotaKey = (portee, cle, periode) => `${portee}|${cle}|${periode}`;
function quotaRpc(fn, a) {
  if (fn === 'reserver_compteur') {
    const m = quotaMeta(a.p_granularite);
    const k = quotaKey(a.p_portee, a.p_cle, m.periode);
    const cur = quota.counters.get(k) || 0;
    const ok = a.p_delta <= a.p_limite && cur + a.p_delta <= a.p_limite;
    if (ok) quota.counters.set(k, cur + a.p_delta);
    quota.calls.push({ fn, portee: a.p_portee, cle: a.p_cle, ok });
    return [{ ok, valeur: ok ? cur + a.p_delta : cur, ...m }];
  }
  if (fn === 'liberer_compteur') {
    const k = quotaKey(a.p_portee, a.p_cle, a.p_periode);
    const v = Math.max((quota.counters.get(k) || 0) - a.p_delta, 0);
    if (quota.counters.has(k)) quota.counters.set(k, v);
    quota.calls.push({ fn, portee: a.p_portee, cle: a.p_cle });
    return v;
  }
  if (fn === 'lire_compteur') {
    const m = quotaMeta(a.p_granularite);
    return [{ valeur: quota.counters.get(quotaKey(a.p_portee, a.p_cle, m.periode)) || 0, ...m }];
  }
  return null;
}

const stats = { tokenHashVerifications: 0, byHash: {} };
const usedHashes = new Set();

http
  .createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    // CORS : le navigateur appelle directement /auth/v1/* (connexion par code, verifyOtp).
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', '*');
    res.setHeader('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      return res.end();
    }
    if (p === '/health') return send(res, 200, { ok: true });
    // Nombre de validations d'un jeton donné (?hash=) : indépendant des tests qui tournent en parallèle.
    if (p === '/__stats') return send(res, 200, { count: stats.byHash[u.searchParams.get('hash') || ''] || 0 });
    // Connexion par code : envoi du lien/code (sans effet) et vérification du code (n'importe quel code à 6 chiffres
    // valide, sauf 000000). Le jeton renvoyé n'est pas signé : /auth/v1/user ne le contrôle pas.
    if (p === '/auth/v1/otp') return send(res, 200, {});
    if (p === '/auth/v1/verify') {
      const body = (await readBody(req)) || {};
      // Lien de connexion (token_hash) : « valide-… » à usage unique ; tout autre jeton, ou un jeton déjà utilisé, est refusé.
      if (body.token_hash !== undefined) {
        stats.tokenHashVerifications++;
        stats.byHash[body.token_hash] = (stats.byHash[body.token_hash] || 0) + 1;
        if (!/^valide-[a-z0-9]{16,}$/.test(String(body.token_hash)) || usedHashes.has(body.token_hash)) return send(res, 403, { code: 403, error_code: 'otp_expired', msg: 'Email link is invalid or has expired' });
        usedHashes.add(body.token_hash);
        body.token = '123456';
        body.email = body.email || 'lien@example.com';
      }
      if (!/^\d{6}$/.test(String(body.token || '')) || body.token === '000000') return send(res, 403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
      const exp = Math.floor(Date.now() / 1000) + 86400;
      const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: `u-${Date.now()}-${Math.random().toString(36).slice(2)}`, aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
      return send(res, 200, { access_token: jwt, token_type: 'bearer', expires_in: 86400, expires_at: exp, refresh_token: 'r', user: { id: 'u1', aud: 'authenticated', role: 'authenticated', email: String(body.email || 'test@example.com'), app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } });
    }
    if (p === '/auth/v1/user') {
      // L'identifiant vient du jeton (un utilisateur par test) : la limite de débit par utilisateur du serveur ne s'accumule pas entre tests.
      let claims = {};
      try { claims = JSON.parse(Buffer.from((req.headers.authorization || '').split('.')[1] || '', 'base64url').toString()); } catch {}
      // Adresse : celle du jeton s'il en porte une (`email: null` : compte sans adresse), sinon l'adresse fictive habituelle.
      const email = 'email' in claims ? claims.email || '' : 'test@example.com';
      return send(res, 200, { id: claims.sub || 'u1', aud: 'authenticated', role: 'authenticated', email, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
    }
    // Date de fin de la base ADEME (agrégation « max » de date_reception_dpe).
    if (p === '/ademe-metric') return send(res, 200, { total: 1, metric: '2026-12-09' });
    if (p === '/ademe') {
      const qs = u.searchParams.get('qs') || '';
      // Panne simulée de l'ADEME : signature à 7777 kWh/m²/an (tests de remboursement du quota).
      if (/conso_5_usages_par_m2_ep:\[77(76|77)/.test(qs)) return send(res, 500, { message: 'panne simulée' });
      // Pagination (data-fair : `size`, curseur `after`, lien `next`) : une signature à 3000 kWh/m²/an renvoie 20 000 lignes
      // sur autant d'adresses distinctes, pour tester le plafond de lecture et l'alerte de liste tronquée.
      if (/conso_5_usages_par_m2_ep:\[2999/.test(qs)) {
        const size = Number(u.searchParams.get('size') || 10);
        const after = Number(u.searchParams.get('after') || 0);
        const results = Array.from({ length: Math.max(0, Math.min(size, 20000 - after)) }, (_, i) =>
          ademe({ numero_dpe: `2613EPAGE${String(after + i).padStart(6, '0')}`, identifiant_ban: `13204_P${after + i}_00001`, adresse_ban: `${after + i + 1} Rue de la pagination 13004 Marseille`, conso_5_usages_par_m2_ep: 3000, emission_ges_5_usages_par_m2: 60 }));
        const hasNext = after + size < 20000;
        return send(res, 200, { total: 20000, results, ...(hasNext ? { next: `https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines?qs=${encodeURIComponent(qs)}&size=${size}&after=${after + size}` } : {}) });
      }
      // Fidèle à l'ADEME : filtre sur conso / GES en plage [a TO b] (ou égalité) quand la requête en porte une.
      const inRange = (field, v) => {
        // Bornes `[a TO b]` (b inclus) ou `[a TO b}` (b EXCLU) : syntaxe Lucene acceptée par l'ADEME réelle.
        const r = new RegExp(field + ':\\[(-?[\\d.]+) TO (-?[\\d.]+)([\\]}])').exec(qs);
        if (r) return v != null && v >= Number(r[1]) && (r[3] === '}' ? v < Number(r[2]) : v <= Number(r[2]));
        const e = new RegExp(field + ':(-?[\\d.]+)').exec(qs);
        return e ? v === Number(e[1]) : true;
      };
      let rows = [...ADEME_BOISSON, ...ADEME_38, ...ADEME_3, ...ADEME_SANSNUM, ...ADEME_MIXTE, ...ADEME_79, ...ADEME_REPARTI, ...ADEME_91, ...ADEME_SELOGER, ...ADEME_FIGARO, ...ADEME_BEAUCOUP, ...ADEME_MAISON, ...ADEME_BIENICI, ...ADEME_DUCLAUX, ...ADEME_IMMEUBLE, ...ADEME_ANNEE, ...ADEME_BDNB, ...ADEME_ELARGI].filter(
        (r) => inRange('conso_5_usages_par_m2_ep', r.conso_5_usages_par_m2_ep) && inRange('emission_ges_5_usages_par_m2', r.emission_ges_5_usages_par_m2)
      );
      // Fidèle à l'ADEME réelle : une clause sur l'étage ne renvoie que les DPE qui l'ont, égal.
      // L'application ne doit JAMAIS l'envoyer (l'étage n'élimine pas) : si elle le fait, les résultats se vident.
      // Filtre de type de bien (lib/ademe.ts::typeClause) : maison seule, ou appartement + immeuble.
      if (/type_batiment:maison/.test(qs)) rows = rows.filter((r) => r.type_batiment === 'maison');
      else if (qs.includes('(type_batiment:appartement OR type_batiment:immeuble)')) rows = rows.filter((r) => r.type_batiment === 'appartement' || r.type_batiment === 'immeuble');
      const m = /numero_etage_appartement:(\d+)/.exec(qs);
      if (m) rows = rows.filter((r) => r.numero_etage_appartement === Number(m[1]));
      return send(res, 200, { total: rows.length, results: rows });
    }
    // --- Faux BDNB : file de réponses scriptées PAR CLÉ de bâtiment (aucun état partagé entre tests : chaque test
    // utilise des clés qui lui sont propres), et compteur de requêtes par clé. Sans script : 200 avec un bâtiment
    // « générique » (5 niveaux, 12 logements, 1950) ; clé en `_ABSENT` : 200 vide ; clé en `_PANNE` : 504.
    if (p === '/__bdnb') {
      if (req.method === 'POST') {
        const b = await readBody(req);
        if (b.reset) { for (const k of [...bdnb.counts.keys()]) if (k.startsWith(b.reset)) bdnb.counts.delete(k); for (const k of [...bdnb.scripts.keys()]) if (k.startsWith(b.reset)) bdnb.scripts.delete(k); return send(res, 200, { ok: true }); }
        bdnb.scripts.set(b.key, b.responses);
        return send(res, 200, { ok: true });
      }
      const prefix = u.searchParams.get('prefix') || '';
      let total = 0; const byKey = {};
      for (const [k, n] of bdnb.counts) if (k.startsWith(prefix)) { total += n; byKey[k] = n; }
      return send(res, 200, { total, byKey });
    }
    // Faux BAN (centre de commune, `type=municipality`) : 63000 → Clermont-Ferrand ; tout autre code → aucun résultat.
    if (p === '/ban') {
      const q = u.searchParams.get('q');
      const features = q === '63000' ? [{ geometry: { coordinates: [3.107055, 45.786671] }, properties: { label: 'Clermont-Ferrand', postcode: '63000' } }] : [];
      return send(res, 200, { type: 'FeatureCollection', features, query: q });
    }
    if (p === '/bdnb') {
      // Faux PostgREST BDNB : réponses plafonnées à 10 lignes (comme l'API réelle, `x-max-items-per-call: 10`), `offset`
      // pour paginer, filtres `eq.` ou `in.(a,b)`. Compteurs : `__rel` / `__data` = requêtes HTTP de chaque étape ;
      // un compteur par clé = demandes de DONNÉES de cette clé (page 0 seulement). Les scripts par clé ne sont consommés
      // qu'à la page 0 ; une requête en erreur échoue pour TOUT le lot, comme l'API réelle.
      const list = (v) => { const m = (v || '').match(/^(?:eq\.|in\.\()(.*?)\)?$/); return m && m[1] ? m[1].split(',') : []; };
      const offset = Number(u.searchParams.get('offset') || 0);
      const page = (rows) => send(res, 200, rows.slice(offset, offset + 10));
      const adrKeys = list(u.searchParams.get('cle_interop_adr'));
      if (adrKeys.length) {
        // Table de liaison : un bâtiment par clé (15 pour `_MULTI`, aucun pour `_SANSLIEN`), jamais scriptée.
        bdnb.counts.set('__rel', (bdnb.counts.get('__rel') || 0) + 1);
        const rows = [];
        for (const k of [...adrKeys].sort()) {
          if (k.includes('_SANSLIEN')) continue;
          if (k.includes('_MULTI')) for (let i = 1; i <= 15; i++) rows.push({ cle_interop_adr: k, batiment_groupe_id: `bg-${k}-${String(i).padStart(2, '0')}` });
          else rows.push({ cle_interop_adr: k, batiment_groupe_id: `bg-${k}` });
        }
        return page(rows);
      }
      const keys = list(u.searchParams.get('cle_interop_adr_principale_ban'));
      bdnb.counts.set('__data', (bdnb.counts.get('__data') || 0) + 1);
      const rows = [];
      let failure = null;
      for (const cle of keys) {
        if (offset === 0) bdnb.counts.set(cle, (bdnb.counts.get(cle) || 0) + 1);
        const queue = offset === 0 ? bdnb.scripts.get(cle) : null;
        const step = queue && queue.length ? (queue.length > 1 ? queue.shift() : queue[0]) : null;
        if (step) {
          if (step.status !== 200) { failure = failure || step; continue; }
          for (const r of step.body ?? []) rows.push({ ...r, cle_interop_adr_principale_ban: cle });
          continue;
        }
        if (cle.includes('_PANNE')) { failure = failure || { status: 504 }; continue; }
        if (cle.includes('_ABSENT') || cle.includes('_SANSLIEN')) continue;
        const base = { libelle_adr_principale_ban: cle, hauteur_mean: 15, annee_construction: 1950, nb_log: 12, nb_log_rnc: null, nb_niveau: 5, surface_emprise_sol: 200, classe_bilan_dpe: 'D', cle_interop_adr_principale_ban: cle };
        if (cle.includes('_MULTI')) for (let i = 1; i <= 15; i++) rows.push({ ...base, batiment_groupe_id: `bg-${cle}-${String(i).padStart(2, '0')}`, surface_emprise_sol: 100 + i, usage_principal_bdnb_open: 'Résidentiel collectif' });
        else rows.push({ ...base, batiment_groupe_id: `bg-${cle}` });
      }
      if (failure) {
        res.writeHead(failure.status, { 'Content-Type': 'application/json', ...(failure.headers || {}) });
        return res.end(JSON.stringify(failure.body ?? (failure.status === 200 ? [] : { message: 'erreur simulée' })));
      }
      return page(rows);
    }

    // --- Formulaire de contact : faux Brevo (POST /brevo, courriers gardés en mémoire) et faux compteur d'envois
    // (table dpe_contact_envoi : une date par envoi réussi). Pilotage : POST /__contact { count, brevoStatus, reset },
    // lecture : GET /__contact -> { count, mails }. Les tests filtrent les courriers par un marqueur unique.
    // Commande de test des compteurs : horloge simulée, panne, migration absente, valeurs imposées, relevé.
    // Cloudflare siteverify simulé : jeton « bon » (recherche) ou « connexion » (autre usage) ; tout autre jeton est refusé.
    if (p === '/turnstile') {
      let brut = '';
      for await (const morceau of req) brut += morceau;
      const jeton = new URLSearchParams(brut).get('response');
      if (jeton === 'bon' || jeton === 'connexion') return send(res, 200, { success: true, action: jeton === 'bon' ? 'recherche' : 'connexion' });
      return send(res, 200, { success: false, 'error-codes': ['invalid-input-response'] });
    }
    if (p === '/__quota') {
      if (req.method === 'POST') {
        const b = (await readBody(req)) || {};
        if (b.reset) { quota.counters.clear(); quota.clock = null; quota.down = false; quota.absent = false; quota.downPortee = null; quota.calls.length = 0; }
        if ('clock' in b) quota.clock = b.clock;
        if (typeof b.down === 'boolean') quota.down = b.down;
        if (typeof b.absent === 'boolean') quota.absent = b.absent;
        if ('downPortee' in b) quota.downPortee = b.downPortee; // panne d'un seul compteur (ex. « bdnb_global »)
        if (b.set) { const gran = b.set.granularite || 'mois'; quota.counters.set(quotaKey(b.set.portee, b.set.cle, b.set.periode || quotaMeta(gran).periode), b.set.valeur); }
        return send(res, 200, { ok: true });
      }
      const portee = u.searchParams.get('portee'), cle = u.searchParams.get('cle'), gran = u.searchParams.get('granularite') || 'mois';
      if (portee) return send(res, 200, { valeur: quota.counters.get(quotaKey(portee, cle, quotaMeta(gran).periode)) || 0 });
      return send(res, 200, { calls: quota.calls, counters: Object.fromEntries(quota.counters) });
    }
    if (p.startsWith('/rest/v1/rpc/')) {
      // Comme la passerelle réelle : la clé secrète seule, en `apikey`, jamais en Authorization.
      if (req.headers.authorization || !req.headers.apikey) { res.statusCode = 403; return res.end(); }
      if (quota.absent) return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.' + p.split('/').pop() + ' in the schema cache', hint: null });
      if (quota.down) return send(res, 500, { message: 'compteurs indisponibles' });
      const args = (await readBody(req)) || {};
      if (quota.downPortee && args.p_portee === quota.downPortee) return send(res, 500, { message: 'compteur indisponible' });
      const out = quotaRpc(p.split('/').pop(), args);
      return send(res, out === null ? 404 : 200, out);
    }
    if (p === '/__contact') {
      if (req.method === 'POST') {
        const b = (await readBody(req)) || {};
        if (b.reset) { contact.mails.length = 0; contact.sent.length = 0; contact.brevoStatus = 200; contact.counterDown = false; contact.apiKeys.length = 0; }
        if (typeof b.count === 'number') { contact.sent.length = 0; for (let i = 0; i < b.count; i++) contact.sent.push(new Date().toISOString()); }
        if (typeof b.brevoStatus === 'number') contact.brevoStatus = b.brevoStatus;
        if (typeof b.counterDown === 'boolean') contact.counterDown = b.counterDown;
        return send(res, 200, { ok: true });
      }
      return send(res, 200, { count: contact.sent.length, mails: contact.mails, apiKeys: contact.apiKeys });
    }
    if (p === '/brevo') {
      const b = await readBody(req);
      contact.apiKeys.push(req.headers['api-key'] || null);
      if (contact.brevoStatus !== 200) return send(res, contact.brevoStatus, { code: 'simulated', message: 'erreur simulée' });
      contact.mails.push(b);
      return send(res, 201, { messageId: '<test@brevo>' });
    }
    if (p === '/rest/v1/dpe_contact_envoi') {
      // Comme la passerelle Supabase réelle observée : une clé secrète envoyée aussi en Authorization est refusée (403 vide).
      if (req.headers.authorization || !req.headers.apikey) { res.statusCode = 403; return res.end(); }
      if (contact.counterDown) return send(res, 500, { message: 'compteur indisponible' });
      if (req.method === 'POST') { contact.sent.push(new Date().toISOString()); return send(res, 201, null); }
      const since = (u.searchParams.get('envoye_le') || '').match(/gte\.(.+)/)?.[1] || '';
      const n = contact.sent.filter((t) => !since || t >= since).length;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Range': n ? `0-${n - 1}/${n}` : '*/0' });
      return res.end(req.method === 'HEAD' ? undefined : '[]');
    }

    if (p === '/rest/v1/dpe_search_query') {
      if (req.method === 'POST') {
        const row = await readBody(req);
        // Simulation d'une migration non jouée : colonne facultative inconnue (PostgREST PGRST204) quand la recherche porte ce marqueur.
        if (row && row.notes === '__colonne-energie-absente__' && 'energie_finale_kwh' in row) return send(res, 400, { code: 'PGRST204', details: null, hint: null, message: "Could not find the 'energie_finale_kwh' column of 'dpe_search_query' in the schema cache" });
        if (row && row.notes === '__colonne-niveaux-absente__' && 'nb_niveaux' in row) return send(res, 400, { code: 'PGRST204', details: null, hint: null, message: "Could not find the 'nb_niveaux' column of 'dpe_search_query' in the schema cache" });
        if (row && row.notes === '__colonne-typebien-absente__' && 'type_bien' in row) return send(res, 400, { code: 'PGRST204', details: null, hint: null, message: "Could not find the 'type_bien' column of 'dpe_search_query' in the schema cache" });
        const id = `q-created-${++seq}`;
        store.dpe_search_query.set(id, { ...query(id), created_at: new Date().toISOString(), ...row, id });
        return send(res, 201, { id });
      }
      // « Mes recherches » (liste triée, sans id) : les recherches créées par l'utilisateur du jeton, comme la RLS.
      if (req.method === 'GET' && !u.searchParams.get('id') && u.searchParams.get('order')) {
        let sub = 'u1';
        try { sub = JSON.parse(Buffer.from((req.headers.authorization || '').split('.')[1] || '', 'base64url').toString()).sub || 'u1'; } catch {}
        const mine = [...store.dpe_search_query.values()].filter((q) => q.user_id === sub).reverse();
        res.setHeader('Content-Range', mine.length ? `0-${mine.length - 1}/${mine.length}` : '*/0');
        return send(res, 200, mine);
      }
      const parmi = u.searchParams.get('id') || '';
      if (req.method === 'GET' && parmi.startsWith('in.(')) {
        const ids = parmi.slice(4, -1).split(',').map((k) => k.replace(/^"|"$/g, ''));
        let sub = 'u1';
        try { sub = JSON.parse(Buffer.from((req.headers.authorization || '').split('.')[1] || '', 'base64url').toString()).sub || 'u1'; } catch {}
        return send(res, 200, ids.map((k) => store.dpe_search_query.get(k)).filter((q) => q && q.user_id === sub));
      }
      const id = parmi.replace('eq.', '');
      if (id === 'q-erreur-serveur') return send(res, 200, query(id)); // la lecture des candidats échoue (500) : page d'erreur
      const found = fixtures[id]?.q ?? store.dpe_search_query.get(id) ?? null;
      return send(res, 200, found);
    }
    if (p === '/rest/v1/dpe_candidate') {
      if (req.method === 'POST') {
        const rows = await readBody(req);
        // Même simulation côté candidats : `ademe_conso_ef` inconnue pour les recherches marquées.
        const first = Array.isArray(rows) ? rows[0] : rows;
        const marked = store.dpe_search_query.get(first?.query_id)?.notes === '__colonne-ef-absente__';
        const markedPortee = store.dpe_search_query.get(first?.query_id)?.notes === '__colonne-portee-absente__';
        if (markedPortee && (Array.isArray(rows) ? rows : [rows]).some((r) => 'ademe_portee' in r)) return send(res, 400, { code: 'PGRST204', details: null, hint: null, message: "Could not find the 'ademe_portee' column of 'dpe_candidate' in the schema cache" });
        if (marked && (Array.isArray(rows) ? rows : [rows]).some((r) => 'ademe_conso_ef' in r)) return send(res, 400, { code: '42703', details: null, hint: null, message: 'column "ademe_conso_ef" of relation "dpe_candidate" does not exist' });
        (Array.isArray(rows) ? rows : [rows]).forEach((r, i) => store.dpe_candidate.push({ ...cand(r.query_id, i), ...r, id: `${r.query_id}-c${store.dpe_candidate.length}`, created_at: new Date(Date.now() + store.dpe_candidate.length).toISOString() }));
        return send(res, 201);
      }
      if (req.method === 'PATCH') {
        // Mise à jour filtrée (eq.) des candidats en mémoire ; les fixtures statiques sont modifiables aussi (copie par test).
        const body = await readBody(req);
        const eqs = [...u.searchParams.entries()].filter(([k, v]) => v.startsWith('eq.') && k !== 'select');
        const qidEq = (u.searchParams.get('query_id') || '').replace('eq.', '');
        const pool = fixtures[qidEq]?.cands ?? store.dpe_candidate;
        const hit = pool.filter((c) => eqs.every(([k, v]) => String(c[k]) === v.slice(3)));
        hit.forEach((c) => Object.assign(c, body));
        return send(res, 200, hit);
      }
      // Lecture « bâtiments déjà enrichis » (reprise) : sans filtre query_id, la RLS du propriétaire limite aux recherches
      // de l'utilisateur du jeton (policy dpe_candidate_select_own) ; les fixtures statiques n'en font pas partie.
      const inKeys = u.searchParams.get('identifiant_ban');
      if (inKeys && inKeys.startsWith('in.(') && !u.searchParams.get('query_id')) {
        let sub = 'u1';
        try { sub = JSON.parse(Buffer.from((req.headers.authorization || '').split('.')[1] || '', 'base64url').toString()).sub || 'u1'; } catch {}
        const keys = inKeys.slice(4, -1).split(',').map((k) => k.replace(/^"|"$/g, ''));
        const since = (u.searchParams.get('bdnb_enriched_at') || '').match(/gte\.(.+)/)?.[1];
        const mine = (c) => store.dpe_search_query.get(c.query_id)?.user_id === sub;
        const rows = store.dpe_candidate
          .filter((c) => mine(c) && keys.includes(c.identifiant_ban) && c.bdnb_enriched_at && (!since || c.bdnb_enriched_at >= since))
          .sort((a, b) => String(b.bdnb_enriched_at).localeCompare(String(a.bdnb_enriched_at)));
        return send(res, 200, rows);
      }
      // « Mes biens » : les lignes gardées de l'utilisateur du jeton (comme la RLS), lues par pages (offset / limit).
      if (u.searchParams.get('status') === 'eq.confirme' && !u.searchParams.get('query_id')) {
        let sub = 'u1';
        try { sub = JSON.parse(Buffer.from((req.headers.authorization || '').split('.')[1] || '', 'base64url').toString()).sub || 'u1'; } catch {}
        const toutes = store.dpe_candidate.filter((c) => c.status === 'confirme' && store.dpe_search_query.get(c.query_id)?.user_id === sub);
        const debut = Number(u.searchParams.get('offset') || 0);
        const page = toutes.slice(debut, debut + Math.min(Number(u.searchParams.get('limit') || 1000), 1000));
        res.setHeader('Content-Range', page.length ? `${debut}-${debut + page.length - 1}/${toutes.length}` : `*/${toutes.length}`);
        return send(res, 200, page);
      }
      const dans = u.searchParams.get('query_id') || '';
      if (dans.startsWith('in.(')) {
        const ids = dans.slice(4, -1).split(',').map((k) => k.replace(/^"|"$/g, ''));
        return send(res, 200, store.dpe_candidate.filter((c) => ids.includes(c.query_id)));
      }
      const qid = (u.searchParams.get('query_id') || '').replace('eq.', '');
      if (qid === 'q-erreur-serveur') return send(res, 500, { message: 'detail-interne-secret' });
      const rows = fixtures[qid]?.cands ?? store.dpe_candidate.filter((c) => c.query_id === qid);
      return send(res, 200, rows);
    }
    send(res, 404, {});
  })
  .listen(Number(process.env.MOCK_PORT || 4010), '127.0.0.1');
