import { BIG_CITIES, wholeBigCity } from './arrondissements';
import { communeOfAddress, postalCodeLabel } from './communes';
import type { Candidate, SearchQuery } from '@/types/dpe';

// Lieux d'une recherche pour l'affichage (résultats, historique). SERVEUR UNIQUEMENT : s'appuie sur la table des
// communes. Les anciennes recherches Marseille (arrondissements, « tout Marseille ») restent lisibles.

type PlaceQuery = Pick<SearchQuery, 'chercherToutMarseille' | 'codesPostaux' | 'codePostal'>;

/** Un libellé par pastille : « Tout Marseille », « Tout Paris », ou « 13004 Marseille 4e » pour chaque code postal. */
export function placeLabels(query: PlaceQuery): string[] {
  if (query.chercherToutMarseille) return ['Tout Marseille'];
  const codes = query.codesPostaux ?? (query.codePostal ? [query.codePostal] : []);
  const whole = wholeBigCity(codes);
  if (whole) return [`Tout ${BIG_CITIES[whole].name}`];
  return codes.map((cp) => `${cp} ${postalCodeLabel(cp)}`);
}

/** Commune de chaque candidat (id → libellé), pour la carte de résultat. */
export function communesOfCandidates(candidates: Pick<Candidate, 'id' | 'codePostal' | 'identifiantBan'>[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of candidates) {
    const label = communeOfAddress(c.codePostal, c.identifiantBan);
    if (label) out[c.id] = label;
  }
  return out;
}
