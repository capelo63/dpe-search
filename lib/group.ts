import type { ScoredCandidate } from '@/lib/scoring';
import { compareRelevance, type CandidateScore } from '@/lib/scoring';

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

/** Nombre maximal d'adresses (logements regroupés) enregistrées et affichées par recherche. */
export const MAX_ADDRESSES = 100;

/**
 * Limite aux `max` meilleures adresses, APRÈS calcul des niveaux et classement
 * (jamais avant : le bon bien ne doit pas être coupé parce qu'il arrive tard
 * dans l'ordre ADEME). Les diagnostics d'une même adresse restent ensemble.
 * Renvoie les index conservés (ordre d'origine) et le nombre total d'adresses.
 */
export function keepBestAddresses<T extends Pick<ScoredCandidate, 'identifiantBan' | 'adresse' | 'latitude' | 'longitude'>>(
  items: { candidate: T; score: CandidateScore }[],
  max: number = MAX_ADDRESSES
): { keptIndexes: number[]; totalAddresses: number } {
  const byKey = new Map<string, number[]>();
  items.forEach((it, i) => {
    const key = groupKey(it.candidate);
    const list = byKey.get(key);
    if (list) list.push(i);
    else byKey.set(key, [i]);
  });
  const groups = Array.from(byKey.values()).map((indexes, order) => ({
    indexes,
    order,
    best: indexes.map((i) => items[i].score).sort(compareRelevance)[0],
  }));
  groups.sort((a, b) => compareRelevance(a.best, b.best) || a.order - b.order);
  const kept = new Set(groups.slice(0, max).flatMap((g) => g.indexes));
  return { keptIndexes: items.map((_, i) => i).filter((i) => kept.has(i)), totalAddresses: groups.length };
}

/** Au plus ce nombre d'adresses peut être « Très probable » ; au-delà, elles passent « Possible ». */
export const MAX_TOP_ADDRESSES = 3;

/**
 * Règle d'unicité : « Très probable » n'a de sens que si peu d'adresses
 * l'atteignent. S'il y en a plus de MAX_TOP_ADDRESSES (adresses distinctes,
 * pas diagnostics), toutes passent « Possible » ; l'ordre ne change pas.
 * Évaluée sur les groupes affichés, donc recalculée quand un filtre ou la
 * date de l'annonce réduit la liste.
 */
export function applyUniquenessRule(groups: CandidateGroup[]): { groups: CandidateGroup[]; demoted: boolean } {
  // Seules les correspondances DIRECTES de logements entrent dans la règle. Hors règle, ni comptés ni rétrogradés : les DPE
  // d'immeuble (ils ne disent pas quel appartement est le bon) et les résultats obtenus par consommation recalculée.
  const concerne = (g: CandidateGroup) => g.primary.level === 'tres_probable' && !g.primary.immeuble && !g.primary.consoRecalculee;
  const top = groups.filter(concerne).length;
  if (top <= MAX_TOP_ADDRESSES) return { groups, demoted: false };
  const demote = (c: ScoredCandidate): ScoredCandidate => (c.level === 'tres_probable' ? { ...c, level: 'possible' } : c);
  return {
    demoted: true,
    groups: groups.map((g) => (concerne(g) ? { ...g, primary: demote(g.primary), members: g.members.map(demote) } : g)),
  };
}
