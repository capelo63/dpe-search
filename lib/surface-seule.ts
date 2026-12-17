import type { ScoredCandidate } from '@/lib/scoring';
import { SURFACE_NEAR_TOLERANCE } from '@/lib/scoring';
import type { CandidateGroup } from '@/lib/group';

/**
 * Transparence sur la surface : AUCUN effet sur le niveau, le classement ni la règle d'unicité (ce module ne fait que lire
 * les scores déjà calculés). Un « Très probable » dont la seule preuve discriminante est la surface (±2 %) peut être une
 * coïncidence : on le dit, et on dit combien d'autres adresses ont les mêmes consommation et GES avec une surface proche.
 */

/** « Très probable » confirmé sur la surface seule : ni date du DPE, ni année de construction, ni énergie finale confirmées. */
export function confirmedOnSurfaceOnly(c: Pick<ScoredCandidate, 'level' | 'immeuble' | 'confirmed'>): boolean {
  if (c.level !== 'tres_probable' || c.immeuble) return false;
  const keys = c.confirmed.filter((k) => k.discriminating).map((k) => k.key);
  return keys.length > 0 && keys.every((k) => k === 'surface');
}

/**
 * Nombre d'AUTRES adresses de la recherche (hors DPE d'immeuble entier) dont consommation ET GES sont confirmés et dont la
 * surface est à moins de 8 % de l'annonce. Une adresse compte une fois, quel que soit son nombre de diagnostics.
 */
export function othersWithSameConsoGesAndNearSurface(group: CandidateGroup, groups: CandidateGroup[]): number {
  return groups.filter((g) => g.key !== group.key && g.members.some(matchesConsoGesNearSurface)).length;
}

function matchesConsoGesNearSurface(m: ScoredCandidate): boolean {
  if (m.immeuble || m.surfaceGap == null || m.surfaceGap > SURFACE_NEAR_TOLERANCE + 1e-9) return false;
  const ok = (key: string) => m.confirmed.some((c) => c.key === key);
  return ok('conso') && ok('ges');
}

/** Conseil sous le titre : au moins une adresse confirmée sur la surface seule, et ni date ni année déjà confirmées. */
export function showConfirmationAdvice(groups: CandidateGroup[]): boolean {
  if (!groups.some((g) => confirmedOnSurfaceOnly(g.primary))) return false;
  return !groups.some((g) => g.members.some((m) => m.confirmed.some((c) => c.key === 'date' || c.key === 'annee')));
}
