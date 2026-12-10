import type { ParsedAnnonce } from '@/lib/parse-annonce';
import type { RechercheDraft } from '@/lib/recherche-draft';
import type { ExtractedDpe } from './types';

/** Même type que le collage de texte → même récap, même parcours. */
export function extractedToDraft(e: ExtractedDpe): RechercheDraft {
  const parsed: ParsedAnnonce = {
    conso: e.consoKwh ?? undefined,
    ges: e.gesKg ?? undefined,
    etage: e.etage ?? undefined,
    arrondissement: e.arrondissement != null ? `130${String(e.arrondissement).padStart(2, '0')}` : undefined,
    surface: e.surface ?? undefined,
    dateDpe: e.dateDpe ?? undefined,
    anneeConstruction: e.anneeConstruction ?? undefined,
    energieFinaleKwh: e.energieFinaleKwh ?? undefined,
    nbNiveaux: e.nbNiveaux ?? undefined,
    confidence: 0,
  };
  const q = [parsed.conso, parsed.ges, parsed.etage, parsed.arrondissement];
  parsed.confidence = q.filter((v) => v != null).length / q.length;
  return { raw: '', parsed, capture: { reliability: e.reliability, ...((e.arrondissementsCites?.length ?? 0) >= 2 ? { arrondissementsCites: e.arrondissementsCites } : {}) } };
}
