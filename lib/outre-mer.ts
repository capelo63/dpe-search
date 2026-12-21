// Territoires d'outre-mer : une seule définition, partagée par le serveur et l'interface (aucune dépendance).
//
// Un code postal (97xxx, 98xxx) ou un code INSEE de commune (97xxx, 98xxx) à 5 chiffres désigne un département ou une
// collectivité d'outre-mer. La Corse (20xxx pour les codes postaux, 2A/2B pour l'INSEE) n'en fait pas partie.
// « 97 » seul ne suffit pas à nommer un département (971 à 976) : ce module ne déduit jamais de numéro de département.

const OUTRE_MER = /^9[78]\d{3}$/;

/** Vrai pour un code postal ou un code INSEE à 5 chiffres d'outre-mer (97xxx, 98xxx) ; faux pour tout le reste (France hexagonale, Corse, chaîne invalide). */
export function estOutreMer(code: unknown): boolean {
  return typeof code === 'string' && OUTRE_MER.test(code);
}

/** Vrai si au moins un des codes (codes postaux d'une recherche) est d'outre-mer. */
export function zoneOutreMer(codes: readonly (string | null | undefined)[] | null | undefined): boolean {
  return (codes ?? []).some((c) => estOutreMer(c));
}
