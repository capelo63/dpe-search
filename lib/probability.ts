// Niveaux de confiance affichés sur /shortlist/[queryId]. Le niveau est
// calculé par lib/scoring.ts::scoreCandidate (critères confirmés / contredits
// / non vérifiés) ; ce fichier ne porte que son libellé et son style.
import type { ConfidenceLevel } from '@/lib/scoring';

export type ProbabilityLevel = ConfidenceLevel;

export const PROBABILITY_LABELS: Record<ProbabilityLevel, string> = {
  tres_probable: 'Très probable',
  possible: 'Possible',
  peu_probable: 'Peu probable',
};

/** Fond encre/texte blanc ; fond gris clair/texte encre ; fond blanc bordé/texte secondaire. */
export const PROBABILITY_STYLES: Record<ProbabilityLevel, { badgeBg: string; badgeText: string }> = {
  tres_probable: { badgeBg: 'bg-ink', badgeText: 'text-white' },
  possible: { badgeBg: 'bg-secondary', badgeText: 'text-ink' },
  peu_probable: { badgeBg: 'bg-muted', badgeText: 'text-muted-foreground' },
};
