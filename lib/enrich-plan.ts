import type { Candidate } from '@/types/dpe';
import { hasHouseNumber, inseeFromIdentifiantBan, BDNB_ENRICHMENT_LIMIT, targetKey, type EnrichmentTarget } from '@/lib/bdnb';
import { estOutreMer } from '@/lib/outre-mer';
import { comparePreRank, scoreCandidate, type ScoringQuery } from '@/lib/scoring';

/**
 * Quelles clés BDNB interroger quand l'utilisateur clique ? Fonction pure, partagée par le serveur
 * (app/api/queries/[id]/enrich) et le client (affichage du bouton : rien à faire = pas de bouton).
 *
 *  - « Affiner » (sans `candidateId`) : les BDNB_ENRICHMENT_LIMIT premiers candidats du pré-classement
 *    (date et surface d'abord, cf. comparePreRank ; les données BDNB déjà obtenues sont ignorées pour que
 *    le choix reste le même d'un clic à l'autre), au plus 25 clés distinctes ;
 *  - « Voir le bâtiment » (avec `candidateId`) : la seule clé de ce candidat.
 * Outre-mer : la BDNB n'y couvre aucun bâtiment, ces clés ne sont JAMAIS des cibles (`territoireIndisponible` le dit : « indisponible
 * pour ce territoire », à ne pas confondre avec « absent de la BDNB »).
 * Sont ignorés : les candidats déjà enrichis (un clic déjà fait n'est jamais refait : `bdnbEnrichedAt`
 * renseigné, y compris « bâtiment absent de la BDNB »), les clés sans numéro de voie.
 */
export function planEnrichment(
  query: ScoringQuery,
  candidates: Candidate[],
  scope: { candidateId?: string } = {}
): { targets: EnrichmentTarget[]; candidateIdsByKey: Map<string, string[]>; noNumber: boolean; territoireIndisponible: boolean } {
  let chosen: Candidate[];
  if (scope.candidateId) {
    chosen = candidates.filter((c) => c.id === scope.candidateId);
  } else {
    chosen = candidates
      .map((c, index) => ({
        c,
        index,
        score: scoreCandidate(query, { ...c, bdnbAnneeConstruction: null, bdnbNbNiveau: null, bdnbNbLots: null }),
      }))
      .sort((a, b) => comparePreRank(a.score, b.score) || a.index - b.index)
      .slice(0, BDNB_ENRICHMENT_LIMIT)
      .map((x) => x.c);
  }

  const noNumber = scope.candidateId != null && chosen.length > 0 && !hasHouseNumber(chosen[0].identifiantBan);
  const targets: EnrichmentTarget[] = [];
  const seen = new Set<string>();
  const territoireIndisponible = chosen.some((c) => estOutreMer(inseeFromIdentifiantBan(c.identifiantBan)));
  for (const c of chosen) {
    if (c.bdnbEnrichedAt != null || !hasHouseNumber(c.identifiantBan)) continue;
    // L'INSEE envoyé à la BDNB est le préfixe de la clé d'adresse (jamais déduit du code postal).
    const codeInsee = inseeFromIdentifiantBan(c.identifiantBan);
    if (codeInsee == null || estOutreMer(codeInsee)) continue;
    const t = { codeInsee, identifiantBan: c.identifiantBan };
    const key = targetKey(t);
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(t);
  }

  // Tous les candidats (de la recherche) qui partagent une clé à interroger sont mis à jour avec elle.
  const candidateIdsByKey = new Map<string, string[]>();
  for (const t of targets) candidateIdsByKey.set(targetKey(t), []);
  for (const c of candidates) {
    if (!hasHouseNumber(c.identifiantBan)) continue;
    const codeInsee = inseeFromIdentifiantBan(c.identifiantBan);
    if (codeInsee == null || estOutreMer(codeInsee)) continue;
    candidateIdsByKey.get(targetKey({ codeInsee, identifiantBan: c.identifiantBan }))?.push(c.id);
  }
  return { targets, candidateIdsByKey, noNumber, territoireIndisponible };
}

export type BdnbCriterion = 'annee' | 'niveaux' | 'lots';

/**
 * Critères saisis qui dépendent de la BDNB ET qu'elle pourrait encore faire avancer : pour au moins un candidat
 * dont les données du bâtiment n'ont pas été demandées, le critère reste « non vérifié » (année : seulement si le
 * DPE ne donne pas lui-même une année exacte, qui tranche — confirmée ou contredite). Un critère déjà confirmé ou
 * contredit n'a plus rien à gagner. `saisis` : ceux que l'utilisateur a renseignés (maison : ni niveaux ni lots).
 */
export function pendingBdnbCriteria(
  saisis: BdnbCriterion[],
  pending: { anneeConstructionAdeme?: number | null; criteria: { key: string; status: string }[] }[]
): BdnbCriterion[] {
  const keys: Record<BdnbCriterion, string[]> = { annee: ['annee'], niveaux: ['niveaux', 'niveauxTotal'], lots: ['lots'] };
  return saisis.filter((k) =>
    pending.some((c) => {
      if (k === 'annee' && c.anneeConstructionAdeme != null) return false;
      return c.criteria.some((cr) => keys[k].includes(cr.key) && cr.status === 'unverified');
    })
  );
}
