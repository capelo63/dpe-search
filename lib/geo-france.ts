// Position géographique exploitable sur la carte : France hexagonale + DOM/COM. Sans dépendance, utilisable côté client.
//
// Pourquoi : l'ADEME renseigne `_geopoint` même quand l'adresse n'a PAS été géocodée. Les lignes sans géocodage portent
// `coordonnee_cartographique_x_ban = coordonnee_cartographique_y_ban = 0` (Lambert-93) et un `_geopoint` qui en est la
// reprojection : « -5.98…,-1.36… », en plein golfe de Guinée. Ce n'est ni absent, ni NaN, ni 0 : seul un contrôle d'emprise
// l'écarte. Un tel point, injecté dans `fitBounds`, dézoomait la carte sur l'Europe et l'Afrique.

type Box = { name: string; latMin: number; latMax: number; lonMin: number; lonMax: number };

/** Emprises rectangulaires larges (îles comprises) de la France hexagonale et des territoires d'outre-mer habités : elles écartent (0, 0), le golfe de Guinée, l'Atlantique, l'Afrique et le nord de l'Europe (Londres, Berlin) ; elles n'écartent PAS les voisins immédiats (Belgique, Suisse, nord de l'Espagne). C'est un garde-fou contre les points aberrants, pas une frontière. */
export const FRANCE_BOXES: Box[] = [
  { name: 'France hexagonale', latMin: 41.0, latMax: 51.1, lonMin: -5.5, lonMax: 9.9 },
  { name: 'Guadeloupe', latMin: 15.8, latMax: 16.6, lonMin: -61.9, lonMax: -60.9 },
  { name: 'Martinique', latMin: 14.3, latMax: 15.0, lonMin: -61.3, lonMax: -60.7 },
  { name: 'Saint-Martin / Saint-Barthélemy', latMin: 17.8, latMax: 18.2, lonMin: -63.2, lonMax: -62.7 },
  { name: 'Guyane', latMin: 2.0, latMax: 6.0, lonMin: -54.7, lonMax: -51.5 },
  { name: 'La Réunion', latMin: -21.5, latMax: -20.8, lonMin: 55.0, lonMax: 56.0 },
  { name: 'Mayotte', latMin: -13.1, latMax: -12.5, lonMin: 44.9, lonMax: 45.4 },
  { name: 'Saint-Pierre-et-Miquelon', latMin: 46.7, latMax: 47.2, lonMin: -56.5, lonMax: -56.1 },
];

/** `{ latitude, longitude }` si la position est un couple fini, non nul, dans l'emprise de la France ; sinon null. */
export function validPosition(latitude: unknown, longitude: unknown): { latitude: number; longitude: number } | null {
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude === 0 || longitude === 0) return null;
  const inside = FRANCE_BOXES.some((b) => latitude >= b.latMin && latitude <= b.latMax && longitude >= b.lonMin && longitude <= b.lonMax);
  return inside ? { latitude, longitude } : null;
}

/** Le candidat peut-il figurer sur la carte ? */
export function hasMapPosition(c: { latitude?: number | null; longitude?: number | null }): c is { latitude: number; longitude: number } {
  return validPosition(c.latitude, c.longitude) != null;
}
