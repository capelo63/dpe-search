import { validPosition } from './geo-france';

const BAN_BASE = 'https://api-adresse.data.gouv.fr/search/';
const USER_AGENT = 'dpe-search/0.1 (+contact: contact@whereislebien.fr)';

export type BanResult = {
  label: string;
  latitude: number;
  longitude: number;
  postcode: string;
  citycode: string;
  score: number;
};

type RawBanFeature = {
  geometry: { coordinates: [number, number] };
  properties: {
    label: string;
    postcode: string;
    citycode: string;
    score: number;
  };
};

/**
 * Normalise en Title Case une adresse brute ADEME avant géocodage BAN
 * (ex. "Rue melchion" -> "Rue Melchion") — les adresses ADEME sont parfois
 * mal capitalisées par le diagnostiqueur.
 */
export function normalizeAddress(raw: string): string {
  return raw.toLowerCase().replace(/\p{L}+/gu, (word) => word[0].toUpperCase() + word.slice(1));
}

/**
 * Géocode une adresse via la BAN. Utile en secours pour un candidat sans
 * coordonnées ADEME (`_geopoint` absent) — la plupart des candidats ADEME
 * ont déjà leurs coordonnées, ce wrapper n'est donc pas appelé en routine.
 */
export async function geocodeAddress(address: string, codePostal?: string): Promise<BanResult | null> {
  const url = new URL(BAN_BASE);
  url.searchParams.set('q', normalizeAddress(address));
  url.searchParams.set('limit', '1');
  if (codePostal) url.searchParams.set('postcode', codePostal);

  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) {
    throw new Error(`BAN ${res.status}: ${await res.text()}`);
  }
  const body = (await res.json()) as { features: RawBanFeature[] };
  const feature = body.features[0];
  if (!feature) return null;

  return {
    label: feature.properties.label,
    longitude: feature.geometry.coordinates[0],
    latitude: feature.geometry.coordinates[1],
    postcode: feature.properties.postcode,
    citycode: feature.properties.citycode,
    score: feature.properties.score,
  };
}

/**
 * Centre de la commune d'un code postal (BAN, `type=municipality`) : point de départ de la carte quand aucun candidat n'a de
 * position exploitable. Serveur uniquement. Jamais d'exception : null si le code est invalide, injoignable, hors France.
 */
export async function municipalityCenter(codePostal: string | null | undefined): Promise<[number, number] | null> {
  if (!codePostal || !/^\d{5}$/.test(codePostal)) return null;
  try {
    const url = new URL(BAN_BASE);
    url.searchParams.set('q', codePostal);
    url.searchParams.set('type', 'municipality');
    url.searchParams.set('limit', '1');
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(4000), next: { revalidate: 86400 } });
    if (!res.ok) return null;
    const body = (await res.json()) as { features?: { geometry?: { coordinates?: [number, number] } }[] };
    const c = body.features?.[0]?.geometry?.coordinates;
    const pos = c ? validPosition(c[1], c[0]) : null;
    return pos ? [pos.longitude, pos.latitude] : null;
  } catch {
    return null;
  }
}
