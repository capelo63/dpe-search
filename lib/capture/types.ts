// Import par capture d'écran — types partagés (lecture 100 % dans le navigateur).
// Principe : on ne garde que des chiffres/dates, jamais de texte libre.
import { z } from 'zod';
import { ENERGIE_FINALE_MAX, ENERGIE_FINALE_MIN } from '@/lib/energie-finale';

/** Fiabilité d'une valeur lue : ancrée sur une unité, repli (à vérifier) ou absente. */
export const RELIABILITIES = ['ancre', 'repli', 'absent'] as const;
export type Reliability = (typeof RELIABILITIES)[number];

export const FIELDS = [
  'consoKwh',
  'gesKg',
  'surface',
  'etage',
  'anneeConstruction',
  'dateDpe',
  'arrondissement',
  'energieFinaleKwh',
  'nbNiveaux',
  'codePostal',
  'typeBien',
] as const;
export type CaptureField = (typeof FIELDS)[number];

const rel = z.enum(RELIABILITIES);

export const ExtractedDpeSchema = z
  .object({
    consoKwh: z.number().nullable(),
    gesKg: z.number().nullable(),
    surface: z.number().nullable(),
    etage: z.number().int().nullable(),
    anneeConstruction: z.number().int().nullable(),
    /** AAAA-MM-JJ */
    dateDpe: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
    /** 1..16 */
    arrondissement: z.number().int().min(1).max(16).nullable(),
    /** Arrondissements cités par la page quand ils DIFFÈRENT (≥ 2, ordre croissant) ; vide sinon. */
    arrondissementsCites: z.array(z.number().int().min(1).max(16)).max(8).default([]),
    /** Énergie finale annuelle, kWh/an (« 7 415 kWh/an ») : total, jamais par m². Facultative. */
    energieFinaleKwh: z.number().int().min(ENERGIE_FINALE_MIN).max(ENERGIE_FINALE_MAX).nullable().default(null),
    /** Nombre d'étages de l'immeuble (« Étage 5/6 » → 6, « 3e étage sur 4 » → 4), 1..60. Facultatif. */
    nbNiveaux: z.number().int().min(1).max(60).nullable().default(null),
    /** Code postal à 5 chiffres du bien (« Paris 20e » → 75020, « 31000 Toulouse » → 31000) ; sa validité est vérifiée par /api/communes. */
    codePostal: z.string().regex(/^\d{5}$/).nullable().default(null),
    /**
     * Codes postaux lus à côté de mots qui pourraient être leur commune (hors arrondissements de Paris, Lyon, Marseille) :
     * TRANSITOIRE, jamais enregistré. `readCapture` les vérifie auprès de /api/communes (le nom doit être celui de la
     * commune du code), en retient au plus un dans `codePostal`, puis vide cette liste.
     */
    lieuCandidats: z.array(z.object({ codePostal: z.string().regex(/^\d{5}$/), noms: z.array(z.string().regex(/^[a-z ]{3,40}$/)).max(8) }).strict()).max(6).default([]),
    /** Type de bien lu (« maison », « villa » / « appartement », « studio », « T3 »…). */
    typeBien: z.enum(['maison', 'appartement']).nullable().default(null),
    reliability: z
      .object({
        consoKwh: rel,
        gesKg: rel,
        surface: rel,
        etage: rel,
        anneeConstruction: rel,
        dateDpe: rel,
        arrondissement: rel,
        energieFinaleKwh: rel.default('absent'),
        nbNiveaux: rel.default('absent'),
        codePostal: rel.default('absent'),
        typeBien: rel.default('absent'),
      })
      .strict(),
    /** Consommation / GES lus différemment d'une lecture à l'autre : « à vérifier », toutes les valeurs lues sont montrées. */
    lecturesDouteuses: z.object({ consoKwh: z.array(z.number()).max(6).optional(), gesKg: z.array(z.number()).max(6).optional() }).strict().optional(),
  })
  .strict();

export type ExtractedDpe = z.infer<typeof ExtractedDpeSchema>;

/** Mot reconnu par l'OCR, avec sa boîte (pixels de l'image analysée). */
/** `doubt` : la relecture ciblée a donné un autre chiffre que celui de l'OCR (on garde l'OCR mais la valeur sera « à vérifier »). */
export type OcrWord = { text: string; /** Chiffres lus avec le trait vertical du cadre collé (« 2] ») : la boîte est trop haute, sa hauteur ne dit rien (cf. mergeDigitFragments). */ barGlued?: boolean; x0: number; y0: number; x1: number; y1: number; conf: number; doubt?: boolean; /** `unread` : la relecture ciblée n'a rien pu lire dans la boîte de ce nombre (un chiffre peut être avalé par un trait collé). */ unread?: boolean };

export type OcrResult = { width: number; height: number; words: OcrWord[] };

/** Décision du parseur pour un champ (affichée en mode diagnostic). */
export type FieldDecision = {
  field: CaptureField;
  value: number | string | null;
  reliability: Reliability;
  why: string;
  /** Conso / GES : toutes les lectures candidates et la règle appliquée (mode diagnostic). */
  candidates?: ReadingCandidate[];
  rule?: string;
};

/** Une lecture candidate d'une grandeur : d'où elle vient, ce qu'elle vaut, et si elle a été retenue. */
export type ReadingCandidate = {
  value: number;
  /** « case de gauche », « flèche de l'échelle », « encadré », « chiffre collé à l'unité »… */
  source: string;
  panel: 'gauche' | 'droite' | 'inconnu';
  /** Hauteur des caractères (px) ; 0 si inconnue. */
  h: number;
  conf: number;
  anchor: 'stricte' | 'déformée' | 'aucune';
  retained: boolean;
};

export type ParseOutcome = { extracted: ExtractedDpe; decisions: FieldDecision[] };

export interface CaptureReader {
  read(image: Blob): Promise<ExtractedDpe>;
}

/** Aucun chiffre de diagnostic (conso et GES) → pas de recherche possible. */
export function hasDiagnosticFigures(e: ExtractedDpe): boolean {
  return e.consoKwh != null || e.gesKg != null;
}

/** Au moins un champ lu (même sans conso ni GES) : le récap s'ouvre, les chiffres manquants seront demandés. */
export function hasAnyField(e: ExtractedDpe): boolean {
  return [e.consoKwh, e.gesKg, e.surface, e.etage, e.anneeConstruction, e.dateDpe, e.arrondissement, e.codePostal, e.typeBien, e.energieFinaleKwh].some((v) => v != null);
}

/** Options d'une lecture : annulation (« Changer d'image ») et étapes pour l'affichage. */
export type ReadOptions = {
  signal?: AbortSignal;
  onStage?: (stage: 'lecture' | 'verification') => void;
};
