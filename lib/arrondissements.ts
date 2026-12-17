// Périmètre historique : Marseille intra-muros, CP 13001 à 13016 (parcours « quartier » actuel). Module volontairement
// léger (aucune donnée embarquée) : il est importé côté client. La table France entière est dans lib/communes.ts
// (serveur uniquement, ~2 Mo de JSON).
//
// Les INSEE de Paris (75101-75120), Lyon (69381-69389) et Marseille (13201-13216) sont ceux des ARRONDISSEMENTS
// (secteurs électoraux) : ADEME (code_insee_ban) et BDNB (code_commune_insee) raisonnent à ce niveau, jamais au niveau
// communal global (13055, 75056, 69123). Voir docs/api-notes.md.
export const MARSEILLE_CP_TO_INSEE: Record<string, string> = {
  '13001': '13201',
  '13002': '13202',
  '13003': '13203',
  '13004': '13204',
  '13005': '13205',
  '13006': '13206',
  '13007': '13207',
  '13008': '13208',
  '13009': '13209',
  '13010': '13210',
  '13011': '13211',
  '13012': '13212',
  '13013': '13213',
  '13014': '13214',
  '13015': '13215',
  '13016': '13216',
};

export const MARSEILLE_CODES_POSTAUX = Object.keys(MARSEILLE_CP_TO_INSEE);

export function isMarseillePostalCode(cp: string): boolean {
  return cp in MARSEILLE_CP_TO_INSEE;
}

/** Les trois villes à arrondissements : leurs codes postaux (Paris compte aussi 75116, double du 75016). */
export const BIG_CITIES: Record<'marseille' | 'paris' | 'lyon', { name: string; codes: string[] }> = {
  marseille: { name: 'Marseille', codes: MARSEILLE_CODES_POSTAUX },
  paris: { name: 'Paris', codes: [...Array.from({ length: 20 }, (_, i) => `750${String(i + 1).padStart(2, '0')}`), '75116'] },
  lyon: { name: 'Lyon', codes: Array.from({ length: 9 }, (_, i) => `6900${i + 1}`) },
};

export type BigCityKey = keyof typeof BIG_CITIES;

/** La grande ville d'un code postal (13004 → marseille), ou null. */
export function bigCityOf(cp: string): BigCityKey | null {
  for (const key of Object.keys(BIG_CITIES) as BigCityKey[]) if (BIG_CITIES[key].codes.includes(cp)) return key;
  return null;
}

/** Vrai si tous les codes sont des arrondissements de la MÊME grande ville (« toute la ville » dépasse le plafond de 5 codes). */
export function withinOneBigCity(codes: readonly string[]): boolean {
  if (codes.length === 0) return false;
  const first = bigCityOf(codes[0]);
  return first != null && codes.every((cp) => bigCityOf(cp) === first);
}

/** La grande ville dont la liste contient TOUS les arrondissements (« toute la ville »), ou null. */
export function wholeBigCity(codes: readonly string[]): BigCityKey | null {
  if (!withinOneBigCity(codes)) return null;
  const key = bigCityOf(codes[0])!;
  return BIG_CITIES[key].codes.every((cp) => codes.includes(cp)) ? key : null;
}

/** Vrai si la liste est exactement un ensemble d'arrondissements marseillais (ancien parcours : jusqu'à 16 codes). */
export function allMarseille(codes: readonly string[]): boolean {
  return codes.length > 0 && codes.every(isMarseillePostalCode);
}
