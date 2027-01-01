// ADEME renvoie adresse_ban en minuscules ("rue henri fiocca") — mise en
// forme title-case pour l'affichage (shortlist), en laissant en minuscule
// les particules françaises usuelles sauf en tête d'adresse (convention
// habituelle : "Rue de la Palud", mais "De la Major" si l'adresse commence
// par une particule).
const PARTICLES = new Set(['de', 'la', 'le', 'les', 'du', 'des', "d'", "l'", 'à', 'au', 'aux', 'et']);

function capitalize(segment: string): string {
  if (segment.length === 0) return segment;
  return segment[0].toUpperCase() + segment.slice(1).toLowerCase();
}

/**
 * Capitalise un "sous-mot" (une partie d'un mot séparée par un tiret, ex.
 * "jean" et "baptiste" dans "jean-baptiste"). Gère à part le cas d'une
 * particule collée par une apostrophe ("d'estienne" -> "d'Estienne") : la
 * particule elle-même reste en minuscule (sauf en tête d'adresse), le mot
 * qui suit l'apostrophe est toujours capitalisé.
 */
function capitalizeSubword(subword: string, isFirstOfAddress: boolean): string {
  const apostropheMatch = subword.match(/^([a-zàâäéèêëïîôöùûüç]+)(['’])(.+)$/i);
  if (apostropheMatch) {
    const [, particle, apostrophe, rest] = apostropheMatch;
    const particleLower = particle.toLowerCase();
    const isParticle = PARTICLES.has(`${particleLower}'`);
    const particleOut = isParticle && !isFirstOfAddress ? particleLower : capitalize(particle);
    return `${particleOut}${apostrophe}${capitalize(rest)}`;
  }

  const lower = subword.toLowerCase();
  if (!isFirstOfAddress && PARTICLES.has(lower)) return lower;
  return capitalize(subword);
}

/**
 * Title-case une adresse ("3 rue henri fiocca" -> "3 Rue Henri Fiocca"),
 * particules françaises laissées en minuscule sauf en tête d'adresse, mots
 * composés par un tiret capitalisés de part et d'autre ("jean-jaurès" ->
 * "Jean-Jaurès").
 */
export function toTitleCase(address: string): string {
  const words = address.trim().split(/\s+/).filter(Boolean);
  return words
    .map((word, wordIndex) =>
      word
        .split('-')
        .map((sub, subIndex) => capitalizeSubword(sub, wordIndex === 0 && subIndex === 0))
        .join('-')
    )
    .join(' ');
}

/**
 * Retire le code postal et la ville en fin d'adresse (« 25 boulevard boisson
 * 13004 marseille » -> « 25 boulevard boisson ») : déjà affichés ailleurs.
 * Sans code postal reconnaissable, l'adresse est rendue telle quelle.
 */
export function streetOnly(address: string): string {
  const street = address.replace(/[\s,]*\b\d{5}\b[\s\S]*$/, '').trim();
  return street || address.trim();
}

/** Vrai si l'adresse (rue seule, sans code postal/ville) commence par un numéro de voie. */
export function hasStreetNumber(address: string): boolean {
  return /^\d+/.test(streetOnly(address).trim());
}

/**
 * Adresse complète à coller ailleurs : « 7 Boulevard Velten, 13004 Marseille ». Sans code postal dans l'adresse,
 * celui du résultat est ajouté (la commune manque alors).
 */
export function fullAddress(address: string, codePostal?: string | null): string {
  const m = address.match(/\b(\d{5})\b\s*(.*)$/);
  const commune = toTitleCase(m?.[2] ?? '').replace(/-(Sur|Sous|En|Lès|Lez)(?=-)/g, (s) => s.toLowerCase());
  const ville = [m?.[1] ?? codePostal, commune].filter(Boolean).join(' ');
  return [toTitleCase(streetOnly(address)), ville].filter(Boolean).join(', ');
}
