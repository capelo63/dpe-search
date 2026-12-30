import { groupKey } from '@/lib/group';
import { validPosition } from '@/lib/geo-france';
import type { CandidateStatus } from '@/types/dpe';

export type LigneStatut = {
  query_id: string;
  status: string;
  identifiant_ban: string | null;
  adresse: string;
  latitude: number | null;
  longitude: number | null;
};

// Diagnostics d'une même adresse aux statuts différents : le premier de la liste l'emporte.
const PRIORITE: CandidateStatus[] = ['confirme', 'visite', 'ecarte', 'a_verifier'];

/**
 * Compte, par recherche, les ADRESSES (et non les diagnostics) et leur statut : une carte des résultats à plusieurs
 * diagnostics compte pour une. Même regroupement que les résultats (lib/group.ts::groupKey).
 */
export function compterParAdresse(lignes: LigneStatut[]): Map<string, Partial<Record<CandidateStatus, number>>> {
  const recherches = new Map<string, Map<string, CandidateStatus>>();
  for (const l of lignes) {
    const position = validPosition(l.latitude, l.longitude);
    const cle = groupKey({ identifiantBan: l.identifiant_ban, adresse: l.adresse, latitude: position?.latitude ?? null, longitude: position?.longitude ?? null });
    const adresses = recherches.get(l.query_id) ?? new Map<string, CandidateStatus>();
    recherches.set(l.query_id, adresses);
    const statut = l.status as CandidateStatus;
    const connu = adresses.get(cle);
    if (!connu || PRIORITE.indexOf(statut) < PRIORITE.indexOf(connu)) adresses.set(cle, statut);
  }
  const out = new Map<string, Partial<Record<CandidateStatus, number>>>();
  for (const [id, adresses] of recherches) {
    const comptes: Partial<Record<CandidateStatus, number>> = {};
    for (const s of adresses.values()) comptes[s] = (comptes[s] ?? 0) + 1;
    out.set(id, comptes);
  }
  return out;
}
