// Traduction grand public du score de confiance (lib/scoring.ts, non modifié —
// brief refonte UI : "sauf lecture") en 3 niveaux de probabilité affichés sur
// /shortlist/[queryId]. Seuils proposés (à valider, cf. description de la
// PR) : repris tels quels de lib/scoring.ts::scoreTier, qui distingue déjà
// exactement 3 paliers sur l'échelle réelle du score N/M dynamique :
//   - score === total (tous les critères applicables satisfaits) -> "high"
//   - score === total - 1 (un seul critère manqué)                -> "medium"
//   - le reste (2+ critères manqués)                              -> "low"
// On y accroche simplement un libellé et une couleur grand public, sans
// changer la logique de calcul elle-même.
import { scoreTier, type ScoreTier } from '@/lib/scoring';

export type ProbabilityLevel = 'tres_probable' | 'probable' | 'possible';

const TIER_TO_LEVEL: Record<ScoreTier, ProbabilityLevel> = {
  high: 'tres_probable',
  medium: 'probable',
  low: 'possible',
};

export const PROBABILITY_LABELS: Record<ProbabilityLevel, string> = {
  tres_probable: 'Très probable',
  probable: 'Probable',
  possible: 'Possible',
};

/** Fond encre/texte blanc ; fond jaune/texte encre ; fond gris clair/texte encre — cf. brief. */
export const PROBABILITY_STYLES: Record<ProbabilityLevel, { badgeBg: string; badgeText: string }> = {
  tres_probable: { badgeBg: 'bg-ink', badgeText: 'text-white' },
  probable: { badgeBg: 'bg-highlight', badgeText: 'text-ink' },
  possible: { badgeBg: 'bg-secondary', badgeText: 'text-ink' },
};

export function probabilityLevel(score: number, total: number): ProbabilityLevel {
  return TIER_TO_LEVEL[scoreTier(score, total)];
}
