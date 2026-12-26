import { z } from 'zod';
import { withinOneBigCity } from '@/lib/arrondissements';
import { AGENCE_MAX, CODE_POSTAL_LONGUEUR, CODES_POSTAUX_LISTE_MAX, LIEN_ANNONCE_MAX, NOMBRE_SAISI_MAX, NOTES_MAX } from '@/lib/bornes';
import { ENERGIE_FINALE_MAX, ENERGIE_FINALE_MIN, normalizeEnergieFinale } from '@/lib/energie-finale';

export const etiquetteSchema = z.enum(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
export type Etiquette = z.infer<typeof etiquetteSchema>;

export type CandidateStatus = 'a_verifier' | 'ecarte' | 'confirme' | 'visite';

// Miroir de dpe_search_query (supabase/migrations/20260815_dpe_v0.sql +
// 20260816_dpe_v0_context_constraints.sql + 20260818_dpe_v0_chercher_tout_marseille.sql).
// conso_ep_min/max et emission_ges_min/max sont des colonnes range en base,
// mais V0 fait du matching exact (pas de tolérance, voir scripts/e2e-test.ts) :
// min = max = valeur saisie à l'écriture.
export type SearchQuery = {
  id: string;
  createdAt: string;
  // Nullable jusqu'au déploiement de la migration NOT NULL
  // (supabase/migrations/<date>_rls_user_id_not_null.sql, cf.
  // docs/rls-rollout.md) : les quelques queries orphelines créées avant
  // l'auth (checkpoint V1) sont rattachées manuellement en base (étape A du
  // rollout) avant que la contrainte soit posée. Toujours renseigné par le
  // serveur à l'insertion (jamais par le client), jamais null pour une
  // nouvelle query.
  userId: string | null;
  // Code postal "principal" (premier de codesPostaux, ou seul choisi) —
  // conservé pour l'affichage compact (historique, en-tête shortlist) sans
  // devoir toujours lire le tableau. codesPostaux est la sélection réelle
  // (plusieurs arrondissements possibles depuis le checkpoint refonte UI) ;
  // reste `null` pour les queries créées avant cette migration, ou quand
  // chercherToutMarseille est vrai (les 16 codes sont alors implicites).
  // Codes postaux français quelconques (5 au plus, cf. MAX_CODES_POSTAUX) ; les anciennes recherches Marseille
  // (arrondissements, chercherToutMarseille) restent lisibles telles quelles.
  codePostal: string;
  codesPostaux: string[] | null;
  etiquetteDpe: Etiquette;
  // Nullable depuis V1.1 : l'émission GES (et donc l'étiquette GES qui en
  // dérive, cf. lib/dpe-labels.ts) est désormais facultative en saisie.
  etiquetteGes: Etiquette | null;
  consoEpMin: number | null;
  consoEpMax: number | null;
  emissionGesMin: number | null;
  emissionGesMax: number | null;
  surfaceMin: number | null;
  surfaceMax: number | null;
  etageMin: number | null;
  etageMax: number | null;
  nbLotsMin: number | null;
  nbLotsMax: number | null;
  nbNiveauMax: number | null;
  // Sémantique (fiabilité du moteur) : année de construction du bâtiment
  // annoncée, comparée à ±1 an. Colonne annee_construction ; l'ancienne
  // annee_construction_max (« construit avant X ») n'est plus lue : les
  // anciennes recherches ont donc ici `null`.
  anneeConstruction: number | null;
  // Date du DPE (YYYY-MM-DD), facultative : critère de confiance (cf.
  // lib/scoring.ts), pas un filtre qui retire des candidats.
  dateDpe: string | null;
  // Énergie finale annuelle (kWh/an, total — pas par m²) lue sur l'annonce, facultative : critère « confirmé » seulement
  // (jamais contredit), comparé à conso_5_usages_ef du DPE (cf. lib/scoring.ts).
  energieFinaleKwh: number | null;
  // Nombre d'étages de l'immeuble annoncé (« 3e étage sur 4 » → 4), facultatif : SEUL champ écrit par l'interface. Critère de
  // confiance comparé à la BDNB à un niveau près (jamais contredit pour un écart d'un niveau ; contredit au-delà si la BDNB
  // est plus haute). Le plafond historique nbNiveauMax n'est plus écrit mais reste lu pour les anciennes recherches.
  nbNiveaux: number | null;
  chercherToutMarseille: boolean;
  // Type de bien recherché (colonne facultative `type_bien`, migration 20261212) ; null = peu importe / anciennes recherches.
  typeBien: TypeBien | null;
  listingUrl: string | null;
  listingAgence: string | null;
  notes: string | null;
};

export type NewSearchQuery = Omit<SearchQuery, 'id' | 'createdAt'>;

// Miroir de dpe_candidate.
export type Candidate = {
  id: string;
  queryId: string;
  ademeNumero: string | null;
  identifiantBan: string | null;
  adresse: string;
  codePostal: string;
  latitude: number | null;
  longitude: number | null;
  consoEp: number | null;
  emissionGes: number | null;
  surfaceHabitable: number | null;
  // Dates ADEME (YYYY-MM-DD) : établissement, visite du diagnostiqueur,
  // réception. L'annonce affiche l'une ou l'autre selon la source.
  dateEtablissementDpe: string | null;
  dateVisiteDiagnostiqueur: string | null;
  dateReceptionDpe: string | null;
  // Étage déclaré dans le DPE (numero_etage_appartement) : indicateur d'affichage seulement.
  etageAdeme: number | null;
  // Énergie finale annuelle du DPE (conso_5_usages_ef, kWh/an) : critère de classement.
  consoEfAdeme: number | null;
  // Portée du DPE ADEME : « immeuble » = diagnostic de l'immeuble entier (surface non comparable à celle de l'annonce) ;
  // null = anciens candidats (colonne facultative absente), traités comme un logement.
  ademePortee: 'immeuble' | 'logement' | null;
  // Année / période de construction déclarées dans le DPE (secours BDNB).
  anneeConstructionAdeme: number | null;
  periodeConstruction: string | null;
  bdnbAnneeConstruction: number | null;
  bdnbHauteurMoyenne: number | null;
  bdnbSurfaceBatie: number | null;
  bdnbNbLots: number | null;
  bdnbNbNiveau: number | null;
  bdnbDpeBatiment: string | null;
  bdnbEnrichedAt: string | null;
  status: CandidateStatus;
  notes: string | null;
  createdAt: string;
};

export type NewCandidate = Omit<Candidate, 'id' | 'createdAt'>;

// --- Schéma Zod partagé client/serveur pour le formulaire de recherche ---
// Utilisé tel quel côté client (validation inline sur submit) et côté
// serveur (POST /api/queries) : une seule définition, un seul comportement.

/**
 * Nettoie un nombre "bruité" collé depuis une annonce (ex. "206 kWh/m²/an EP",
 * "8 kgCO2/m²/an") : ne garde que chiffres/point/virgule, puis parseFloat.
 * parseFloat s'arrête à la première virgule (pas de conversion virgule ->
 * point) : sans incidence ici, les signatures DPE affichées sur une annonce
 * sont toujours des entiers (voir docs/api-notes.md).
 * Exportée pour être réutilisée telle quelle par l'affichage "DPE calculé"
 * en live dans app/page.tsx (même nettoyage que la validation Zod, pas de
 * logique dupliquée).
 */
export function cleanNoisyNumber(val: unknown): unknown {
  if (typeof val === 'number' || val == null) return val;
  if (typeof val !== 'string') return val;
  const cleaned = val.replace(/[^\d.,]/g, '');
  if (cleaned === '') return undefined;
  const parsed = parseFloat(cleaned);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/** Au-delà de NOMBRE_SAISI_MAX caractères, la valeur n'est pas nettoyée : le schéma numérique la refuse. */
const tropLong = (v: unknown): boolean => typeof v === 'string' && v.length > NOMBRE_SAISI_MAX;

function noisy<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((v) => (tropLong(v) ? v : cleanNoisyNumber(v)), schema);
}

/** Un code postal français : 5 chiffres. L'existence du code (table La Poste) est vérifiée côté serveur (lib/communes.ts, hors bundle client). */
export const codePostalSchema = z.string().regex(/^\d{5}$/, { message: 'Code postal à 5 chiffres' });

/** Plafond de codes postaux par recherche (hors « toute la ville » et hors ancien parcours Marseille : jusqu'à 16 arrondissements). */
export const MAX_CODES_POSTAUX = 5;

/** Type de bien recherché : filtre `type_batiment` de l'ADEME. `null` / absent = peu importe. */
export const typeBienSchema = z.enum(['maison', 'appartement']);
export type TypeBien = z.infer<typeof typeBienSchema>;

/**
 * Liste des codes postaux : nombre et longueur des éléments vérifiés AVANT de valider chacun (le refus s'arrête là, sans
 * une erreur par élément).
 */
const listeCodesPostauxSchema = z
  .custom<string[]>(
    (v) => Array.isArray(v) && v.length <= CODES_POSTAUX_LISTE_MAX && v.every((e) => typeof e === 'string' && e.length <= CODE_POSTAL_LONGUEUR),
    { message: 'Liste de codes postaux invalide' }
  )
  .pipe(z.array(codePostalSchema));

export const newSearchQuerySchema = z
  .object({
    // (a) Signature DPE — conso EP seule est obligatoire. Les étiquettes
    // sont calculées (lib/dpe-labels.ts::computeDpeLabels) à partir des
    // valeurs numériques, donc facultatives ici : présentes seulement si
    // l'utilisateur a activé la surcharge manuelle (~5% de cas, ancien DPE
    // avec des seuils différents). L'émission GES elle-même est facultative
    // depuis V1.1 — sans elle, la recherche perd une dimension mais reste
    // exploitable (cf. lib/ademe.ts::searchDpe et lib/scoring.ts).
    etiquetteDpe: etiquetteSchema.optional(),
    etiquetteGes: etiquetteSchema.optional(),
    consoEp: noisy(z.number().nonnegative()),
    emissionGes: noisy(z.number().nonnegative().optional()),
    // Facultatif : l'étage n'est PAS un filtre ADEME (jamais envoyé à l'API). Il est
    // comparé après coup à numero_etage_appartement (souvent 0 par défaut) : critère
    // confirmé / non vérifié, jamais une contradiction (cf. lib/scoring.ts::etageIndicator).
    // (GES ou surface restent requis : cf. .refine ci-dessous.)
    etage: noisy(z.number().int().nonnegative().optional()),

    // (b) Périmètre géographique — un ou plusieurs arrondissements, ou tout
    // Marseille (cf. .refine ci-dessous : l'un des deux est obligatoire).
    codesPostaux: listeCodesPostauxSchema.default([]),
    chercherToutMarseille: z.boolean().default(false),
    // Type de bien (facultatif) : maison ou appartement ; `null` / absent = peu importe (aucun filtre, comportement historique).
    typeBien: typeBienSchema.nullish().transform((v) => v ?? null),
    // « Chercher dans tous les types », après une recherche « maison » sans résultat : aucun filtre de type, et les DPE
    // d'immeuble filtrés sur leur surface totale.
    typeElargi: z.boolean().optional(),

    // (c) Contraintes contexte — optionnelles, repliables dans le formulaire
    surfaceApprox: noisy(z.number().positive().optional()),
    surfaceTolerancePct: noisy(z.number().min(0).max(100).optional()).default(15),
    nbNiveauMax: noisy(z.number().int().nonnegative().optional()),
    nbNiveaux: noisy(z.number().int().min(1, 'Niveaux : 1 minimum').max(60, 'Niveaux : 60 maximum').optional()),
    nbLotsMin: noisy(z.number().int().nonnegative().optional()),
    nbLotsMax: noisy(z.number().int().nonnegative().optional()),
    anneeConstruction: noisy(z.number().int().optional()),
    // Date du DPE (facultative) : un <input type="date"> envoie YYYY-MM-DD.
    dateDpe: z
      .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date au format AAAA-MM-JJ'), z.literal('')])
      .optional()
      .transform((v) => (v ? v : undefined)),
    // Énergie finale annuelle en kWh/an (facultative) : total, pas par m² (plausible : 200 à 100 000).
    energieFinaleKwh: z.preprocess(
      (v) => (v === '' || v == null ? undefined : tropLong(v) ? v : (normalizeEnergieFinale(v) ?? v)), // arrondi à l'entier ; invalide : valeur brute, refusée ci-dessous
      z.number().int().min(ENERGIE_FINALE_MIN, 'Énergie finale : 200 kWh/an minimum').max(ENERGIE_FINALE_MAX, 'Énergie finale : 100 000 kWh/an maximum').optional()
    ),

    // (d) Référence annonce — optionnelle
    listingUrl: z
      .union([z.string().max(LIEN_ANNONCE_MAX).url(), z.literal('')])
      .optional()
      .transform((v) => (v ? v : undefined)),
    listingAgence: z
      .string()
      .max(AGENCE_MAX, `Agence : ${AGENCE_MAX} caractères maximum`)
      .optional()
      .transform((v) => (v ? v : undefined)),
    // Ancien champ « prix » : accepté puis ignoré (onglet ouvert avant la mise à jour), jamais enregistré.
    listingPrix: z.unknown().optional().transform(() => undefined),
    notes: z
      .string()
      .max(NOTES_MAX, `Notes : ${NOTES_MAX} caractères maximum`)
      .optional()
      .transform((v) => (v ? v : undefined)),
  })
  // .strict() : rejette tout champ inconnu au lieu de le retirer
  // silencieusement — en particulier un éventuel `userId` envoyé par un
  // client malveillant, qui n'a de toute façon aucun effet ici puisque
  // POST /api/queries ignore le corps de la requête pour cette valeur et
  // utilise toujours l'utilisateur de la session (cf. app/api/queries/route.ts).
  .strict()
  .refine((data) => data.nbLotsMin == null || data.nbLotsMax == null || data.nbLotsMin <= data.nbLotsMax, {
    message: 'Le nb de lots min doit être ≤ au nb de lots max',
    path: ['nbLotsMax'],
  })
  // Garde-fou de volume : la conso seule peut renvoyer plus de 2 000 lignes. L'étage, lui, est facultatif.
  .refine((data) => data.emissionGes != null || data.surfaceApprox != null, {
    message: 'Indique le GES ou la surface : la consommation seule renvoie trop de logements.',
    path: ['surfaceApprox'],
  })
  .refine((data) => data.chercherToutMarseille || data.codesPostaux.length > 0, {
    message: 'Indique au moins un code postal ou une commune',
    path: ['codesPostaux'],
  })
  .refine((data) => new Set(data.codesPostaux).size === data.codesPostaux.length, {
    message: 'Un code postal ne peut être choisi qu\'une fois',
    path: ['codesPostaux'],
  })
  // Plafond de 5 codes postaux ; les arrondissements d'une même grande ville (Paris, Lyon, Marseille : « toute la ville »,
  // ou l'ancien parcours Marseille jusqu'à 16) restent permis.
  .refine((data) => data.codesPostaux.length <= MAX_CODES_POSTAUX || withinOneBigCity(data.codesPostaux), {
    message: `Cinq codes postaux au plus par recherche`,
    path: ['codesPostaux'],
  });

export type NewSearchQueryInput = z.infer<typeof newSearchQuerySchema>;
