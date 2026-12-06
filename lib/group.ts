import type { ScoredCandidate } from '@/lib/scoring';
import { compareRelevance } from '@/lib/scoring';

/**
 * Plusieurs DPE peuvent décrire le même logement (même clé d'adresse, mêmes
 * coordonnées, souvent même date et même surface — ex. deux diagnostics
 * émis le même jour). Ils sont regroupés en une seule carte « N diagnostics ».
 */
export type CandidateGroup = {
  key: string;
  /** Membre le mieux classé : porte le niveau de confiance et les critères affichés. */
  primary: ScoredCandidate;
  /** Tous les diagnostics du groupe (primary inclus), du plus récent au plus ancien. */
  members: ScoredCandidate[];
};

export function groupKey(c: Pick<ScoredCandidate, 'identifiantBan' | 'adresse' | 'latitude' | 'longitude'>): string {
  const coords = c.latitude != null && c.longitude != null ? `${c.latitude.toFixed(5)},${c.longitude.toFixed(5)}` : '';
  return `${c.identifiantBan ?? c.adresse}|${coords}`;
}

function dateOf(c: ScoredCandidate): string {
  return c.dateEtablissementDpe ?? '';
}

export function groupCandidates(candidates: ScoredCandidate[]): CandidateGroup[] {
  const byKey = new Map<string, ScoredCandidate[]>();
  for (const c of candidates) {
    const key = groupKey(c);
    const list = byKey.get(key);
    if (list) list.push(c);
    else byKey.set(key, [c]);
  }
  return Array.from(byKey.entries()).map(([key, members]) => {
    const sorted = [...members].sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
    const primary = [...members].sort(compareRelevance)[0];
    return { key, primary, members: sorted };
  });
}

/** Tri par pertinence des groupes (cf. compareRelevance) ; stable : à égalité, l'ordre d'arrivée est conservé. */
export function rankGroups(groups: CandidateGroup[]): CandidateGroup[] {
  return groups
    .map((g, i) => ({ g, i }))
    .sort((a, b) => compareRelevance(a.g.primary, b.g.primary) || a.i - b.i)
    .map(({ g }) => g);
}
