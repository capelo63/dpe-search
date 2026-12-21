import { validPosition } from './geo-france';

/** Centre de repli (France hexagonale) quand ni les adresses ni la commune n'ont de position : les repères et le cadrage prennent le relais dès qu'il y en a. */
const FRANCE_CENTER: [number, number] = [2.35, 46.6];

/**
 * Centre initial de la carte : le barycentre des adresses localisées du premier code postal de la recherche (le centre
 * d'un code postal n'est pas dans la base La Poste), sinon de toutes les adresses localisées, sinon le centre de la commune
 * (`communeCenter`, calculé côté serveur), sinon le centre de la France.
 * Une adresse n'est « localisée » que si sa position est un couple fini, non nul, dans l'emprise de la France
 * (France hexagonale + outre-mer) : (0, 0) ou un point du golfe de Guinée n'entre ni dans le barycentre ni dans le cadrage.
 * Le `fitBounds` du premier rendu des repères cadre ensuite la carte : ce centre n'est qu'un point de départ.
 */
export function initialMapCenter(
  candidates: { latitude: number | null; longitude: number | null; codePostal?: string | null }[],
  firstCodePostal?: string | null,
  communeCenter?: [number, number] | null
): { center: [number, number]; zoom: number } {
  const located = candidates
    .map((c) => ({ pos: validPosition(c.latitude, c.longitude), codePostal: c.codePostal }))
    .filter((c): c is { pos: { latitude: number; longitude: number }; codePostal: string | null | undefined } => c.pos != null);
  const inFirst = firstCodePostal ? located.filter((c) => c.codePostal === firstCodePostal) : [];
  const pool = inFirst.length > 0 ? inFirst : located;
  if (pool.length === 0) {
    const commune = communeCenter ? validPosition(communeCenter[1], communeCenter[0]) : null;
    return commune ? { center: [commune.longitude, commune.latitude], zoom: 12 } : { center: FRANCE_CENTER, zoom: 5 };
  }
  const lng = pool.reduce((s, c) => s + c.pos.longitude, 0) / pool.length;
  const lat = pool.reduce((s, c) => s + c.pos.latitude, 0) / pool.length;
  return { center: [lng, lat], zoom: 12 };
}
