import type { ParsedAnnonce } from '@/lib/parse-annonce';
import type { CaptureField, Reliability } from '@/lib/capture/types';
import { normalizeEnergieFinale } from '@/lib/energie-finale';

export type Doutes = { consoKwh?: number[]; gesKg?: number[] };

const DRAFT_KEY = 'ouestcebien:recherche-draft';

export type RechercheDraft = {
  raw: string;
  parsed: ParsedAnnonce;
  /**
   * Présent seulement pour un import par capture : fiabilité de chaque valeur
   * (jamais l'image elle-même). Absent = brouillon issu du texte collé.
   */
  capture?: { reliability: Record<CaptureField, Reliability>; /** Arrondissements cités quand la page en cite plusieurs (message dédié). */ arrondissementsCites?: number[]; /** Consommation / GES lus de plusieurs façons : non préremplis. */ doutes?: Doutes };
  /**
   * Posé quand la connexion est exigée au lancement de la recherche : toutes les réponses du parcours,
   * pour reprendre à l'écran de lancement après connexion sans rien ressaisir.
   */
  resume?: { answers: Record<string, unknown> };
};

/**
 * Pont entre le collage de l'annonce sur / et le parcours /recherche :
 * sessionStorage plutôt que l'URL (texte potentiellement long) ou un store
 * global (pas de besoin au-delà de cette seule navigation). Lu une fois au
 * montage du parcours puis effacé.
 */
export function writeRechercheDraft(draft: RechercheDraft): void {
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // sessionStorage indisponible : le parcours démarrera simplement sans
    // pré-remplissage, pas bloquant.
  }
}

export function readAndClearRechercheDraft(): RechercheDraft | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(DRAFT_KEY);
    const draft = JSON.parse(raw) as RechercheDraft;
    // Le brouillon est du JSON non contrôlé : l'énergie finale hors bornes / non entière est écartée (même règle que partout).
    if (draft.parsed && draft.parsed.energieFinaleKwh !== undefined) {
      const n = typeof draft.parsed.energieFinaleKwh === 'number' ? normalizeEnergieFinale(draft.parsed.energieFinaleKwh) : undefined;
      if (n === undefined) delete draft.parsed.energieFinaleKwh;
      else draft.parsed.energieFinaleKwh = n;
    }
    if (draft.parsed && draft.parsed.codePostal !== undefined && !(typeof draft.parsed.codePostal === 'string' && /^\d{5}$/.test(draft.parsed.codePostal))) delete draft.parsed.codePostal;
    if (draft.parsed && draft.parsed.typeBien !== undefined && draft.parsed.typeBien !== 'maison' && draft.parsed.typeBien !== 'appartement') delete draft.parsed.typeBien;
    if (draft.parsed && draft.parsed.nbNiveaux !== undefined) {
      const n = draft.parsed.nbNiveaux;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 60) delete draft.parsed.nbNiveaux;
    }
    if (draft.capture) {
      const c = draft.capture.arrondissementsCites;
      const ok = Array.isArray(c) ? c.filter((n) => Number.isInteger(n) && n >= 1 && n <= 16).slice(0, 8) : [];
      if (ok.length >= 2) draft.capture.arrondissementsCites = ok;
      else delete draft.capture.arrondissementsCites;
      const doutes: Doutes = {};
      for (const f of ['consoKwh', 'gesKg'] as const) {
        const v = (draft.capture.doutes as Doutes | undefined)?.[f];
        const nombres = Array.isArray(v) ? v.filter((n) => typeof n === 'number' && Number.isFinite(n)).slice(0, 6) : [];
        if (nombres.length >= 2) doutes[f] = nombres;
      }
      if (doutes.consoKwh || doutes.gesKg) draft.capture.doutes = doutes;
      else delete draft.capture.doutes;
    }
    const a = draft.resume?.answers;
    if (a) {
      // Brouillon non contrôlé : type de bien, codes postaux et libellés sont revalidés (valeur inconnue : écartée).
      if ('typeBien' in a && !['', 'maison', 'appartement', 'peu-importe', 'elargi-maison'].includes(String(a.typeBien))) delete a.typeBien;
      if ('codesPostaux' in a) {
        const c = a.codesPostaux;
        a.codesPostaux = Array.isArray(c) ? c.filter((x): x is string => typeof x === 'string' && /^\d{5}$/.test(x)).slice(0, 25) : [];
      }
      if ('lieux' in a) {
        const l = a.lieux;
        a.lieux =
          l && typeof l === 'object' && !Array.isArray(l)
            ? Object.fromEntries(Object.entries(l as Record<string, unknown>).filter(([k, v]) => /^\d{5}$/.test(k) && typeof v === 'string').map(([k, v]) => [k, String(v).slice(0, 80)]))
            : {};
      }
    }
    if (a && 'energieFinaleKwh' in a) a.energieFinaleKwh = normalizeEnergieFinale(a.energieFinaleKwh)?.toString() ?? '';
    return draft;
  } catch {
    return null;
  }
}
