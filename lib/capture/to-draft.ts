import type { ParsedAnnonce } from '@/lib/parse-annonce';
import type { RechercheDraft } from '@/lib/recherche-draft';
import type { ExtractedDpe } from './types';

/** Même type que le collage de texte → même récap, même parcours. */
export function extractedToDraft(e: ExtractedDpe): RechercheDraft {
  const parsed: ParsedAnnonce = {
    conso: e.consoKwh ?? undefined,
    ges: e.gesKg ?? undefined,
    etage: e.etage ?? undefined,
    // Lecteur plus ancien : seul l'arrondissement de Marseille est connu, il vaut son code postal.
    codePostal: e.codePostal ?? (e.arrondissement != null ? `130${String(e.arrondissement).padStart(2, '0')}` : undefined),
    typeBien: e.typeBien ?? undefined,
    surface: e.surface ?? undefined,
    dateDpe: e.dateDpe ?? undefined,
    anneeConstruction: e.anneeConstruction ?? undefined,
    energieFinaleKwh: e.energieFinaleKwh ?? undefined,
    nbNiveaux: e.nbNiveaux ?? undefined,
    confidence: 0,
  };
  const q = [parsed.conso, parsed.ges, parsed.etage, parsed.codePostal];
  parsed.confidence = q.filter((v) => v != null).length / q.length;
  const reliability = { ...e.reliability };
  if (e.codePostal == null && e.arrondissement != null) reliability.codePostal = reliability.arrondissement;
  return { raw: '', parsed, capture: { reliability, ...(e.lecturesDouteuses ? { doutes: e.lecturesDouteuses } : {}), ...((e.arrondissementsCites?.length ?? 0) >= 2 ? { arrondissementsCites: e.arrondissementsCites } : {}) } };
}
