/** Centre de repli (France métropolitaine) quand aucune adresse n'a de coordonnées : les repères et le cadrage prennent le relais dès qu'il y en a. */
const FRANCE_CENTER: [number, number] = [2.35, 46.6];

/**
 * Centre initial de la carte : le barycentre des adresses localisées du premier code postal de la recherche (le centre
 * d'un code postal n'est pas dans la base La Poste), sinon de toutes les adresses localisées, sinon le centre de la France.
 * Le `fitBounds` du premier rendu des repères cadre ensuite la carte : ce centre n'est qu'un point de départ.
 */
export function initialMapCenter(
  candidates: { latitude: number | null; longitude: number | null; codePostal?: string | null }[],
  firstCodePostal?: string | null
): { center: [number, number]; zoom: number } {
  const located = candidates.filter((c): c is { latitude: number; longitude: number; codePostal?: string | null } => c.latitude != null && c.longitude != null);
  const inFirst = firstCodePostal ? located.filter((c) => c.codePostal === firstCodePostal) : [];
  const pool = inFirst.length > 0 ? inFirst : located;
  if (pool.length === 0) return { center: FRANCE_CENTER, zoom: 5 };
  const lng = pool.reduce((s, c) => s + c.longitude, 0) / pool.length;
  const lat = pool.reduce((s, c) => s + c.latitude, 0) / pool.length;
  return { center: [lng, lat], zoom: 12 };
}
