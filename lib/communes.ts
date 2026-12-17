import raw from './communes-data.json' with { type: 'json' };
import { normalizeSearch, communeDisplayName } from './communes-text';
import { MARSEILLE_CODES_POSTAUX, isMarseillePostalCode, BIG_CITIES, bigCityOf } from './arrondissements';
import { MAX_CODES_POSTAUX } from '@/types/dpe';
import { inseeFromIdentifiantBan } from './bdnb';

// Table France entière : codes postaux ↔ communes ↔ INSEE, issue de la base officielle des codes postaux de La Poste
// (data/019HexaSmal.csv, cf. docs/donnees-codes-postaux.md ; JSON généré par scripts/build-communes.ts).
// SERVEUR UNIQUEMENT : ~1,2 Mo de JSON, à ne jamais importer depuis un composant client (le parcours actuel n'a besoin
// que de lib/arrondissements.ts). Les INSEE de Paris, Lyon et Marseille sont ceux des arrondissements (cf. ce module).
export { MARSEILLE_CODES_POSTAUX, isMarseillePostalCode };

export type Commune = {
  codePostal: string;
  /** Code INSEE de la commune — de l'arrondissement pour Paris, Lyon et Marseille. */
  insee: string;
  /** Libellé d'affichage (« Marseille 4e », « Chessy »). Les accents ne sont pas dans la base La Poste. */
  label: string;
  /** Clé de recherche normalisée (cf. normalizeSearch). */
  search: string;
};

type Data = { v: number; rows: [string, string, string][] };

let byPostalCode: Map<string, Commune[]> | null = null;
let all: Commune[] | null = null;

function load(): Map<string, Commune[]> {
  if (byPostalCode) return byPostalCode;
  const map = new Map<string, Commune[]>();
  const list: Commune[] = [];
  for (const [codePostal, insee, rawLabel] of (raw as Data).rows) {
    // La base La Poste n'a ni tirets ni accents : l'affichage rétablit les tirets (données et JSON inchangés).
    const label = communeDisplayName(rawLabel);
    const c: Commune = { codePostal, insee, label, search: normalizeSearch(label) };
    list.push(c);
    const bucket = map.get(codePostal);
    if (bucket) bucket.push(c);
    else map.set(codePostal, [c]);
  }
  all = list;
  byPostalCode = map;
  return map;
}

/** Les communes d'un code postal (plusieurs pour un code multi-communes : 77700, 46100). Vide si le code est inconnu. */
export function communesForPostalCode(codePostal: string): Commune[] {
  return load().get(codePostal) ?? [];
}

export function isKnownPostalCode(codePostal: string): boolean {
  return load().has(codePostal);
}

/** Les codes INSEE d'un code postal, sans doublon (clé du repli `code_insee_ban` de l'ADEME). */
export function inseeCodesForPostalCode(codePostal: string): string[] {
  return [...new Set(communesForPostalCode(codePostal).map((c) => c.insee))];
}

/** Libellé d'un code postal : la commune seule, ou « Chessy et 4 autres communes » pour un code multi-communes. */
export function postalCodeLabel(codePostal: string): string {
  const cs = communesForPostalCode(codePostal);
  if (cs.length === 0) return codePostal;
  if (cs.length === 1) return cs[0].label;
  return `${cs[0].label} et ${cs.length - 1} autre${cs.length === 2 ? '' : 's'} commune${cs.length === 2 ? '' : 's'}`;
}

/**
 * Recherche pour une saisie assistée : par début de code postal (≥ 2 chiffres) ou par nom (normalisé : accents, tirets,
 * « st » → « saint » indifférents ; les débuts de mot comptent avant les correspondances au milieu).
 */
export function searchCommunes(query: string, limit = 10): Commune[] {
  load();
  const q = query.trim();
  if (q === '') return [];
  if (/^\d+$/.test(q)) return q.length < 2 ? [] : all!.filter((c) => c.codePostal.startsWith(q)).slice(0, limit);
  const n = normalizeSearch(q);
  if (n === '') return [];
  const starts: Commune[] = [];
  const contains: Commune[] = [];
  for (const c of all!) {
    if (c.search.startsWith(n)) starts.push(c);
    else if (c.search.includes(` ${n}`)) contains.push(c);
    if (starts.length >= limit) break;
  }
  return [...starts, ...contains].slice(0, limit);
}

// ---------- Saisie assistée « Où est le bien ? » (route serveur /api/communes) ----------

export type PlaceSuggestion =
  | { kind: 'cp'; codePostal: string; label: string }
  | {
      kind: 'ville';
      /** Libellé de la ville (« Marseille ») ; l'interface écrit « Toute la ville ». */
      label: string;
      /** Tous les codes postaux de la ville. Marseille : la recherche passe par « chercherToutMarseille » (aucun code envoyé). */
      codesPostaux: string[];
      grande: 'marseille' | 'paris' | 'lyon' | null;
    };

let postalCodesByCity: Map<string, string[]> | null = null;

/** Clé de ville : les trois grandes villes regroupent leurs arrondissements, toute autre commune est son code INSEE. */
function cityKeyOf(c: Commune): string {
  const big = bigCityOf(c.codePostal);
  return big ? `big:${big}` : `insee:${c.insee}`;
}

function cityPostalCodes(): Map<string, string[]> {
  if (postalCodesByCity) return postalCodesByCity;
  load();
  const map = new Map<string, Set<string>>();
  for (const c of all!) {
    const k = cityKeyOf(c);
    const set = map.get(k);
    if (set) set.add(c.codePostal);
    else map.set(k, new Set([c.codePostal]));
  }
  postalCodesByCity = new Map([...map].map(([k, v]) => [k, [...v].sort()]));
  return postalCodesByCity;
}

/**
 * Suggestions pour une saisie libre (« code postal ou commune ») : les codes postaux correspondants et, pour une commune
 * à plusieurs codes postaux (Paris, Lyon, Marseille, Toulouse…), « Toute la ville » en tête. Plafond : 5 codes postaux
 * par recherche, hors Paris, Lyon et Marseille ; une autre ville de plus de 5 codes n'a donc pas de « Toute la ville ».
 */
export function placeSuggestions(query: string, limit = 8): PlaceSuggestion[] {
  const found = searchCommunes(query, 60);
  const out: PlaceSuggestion[] = [];
  const seenCity = new Set<string>();
  const seenCp = new Set<string>();
  const cities = cityPostalCodes();
  // « Toute la ville » d'abord : seulement quand la saisie désigne une commune par son NOM (jamais pour un code postal).
  if (!/^\d+$/.test(query.trim())) {
    for (const c of found) {
      const k = cityKeyOf(c);
      if (seenCity.has(k)) continue;
      seenCity.add(k);
      const codes = cities.get(k) ?? [];
      const big = bigCityOf(c.codePostal);
      if (codes.length < 2 || (!big && codes.length > MAX_CODES_POSTAUX)) continue;
      const cityName = big ? BIG_CITIES[big].name : c.label;
      out.push({ kind: 'ville', label: cityName, codesPostaux: codes, grande: big });
    }
  }
  for (const c of found) {
    const key = `${c.codePostal}|${c.label}`;
    if (seenCp.has(key)) continue;
    seenCp.add(key);
    out.push({ kind: 'cp', codePostal: c.codePostal, label: c.label });
  }
  return out.slice(0, limit);
}

/** Libellé d'un code postal pour l'affichage d'une recherche : « Marseille 4e », « Chessy et 4 autres communes ». */
export function labelsForPostalCodes(codes: readonly string[]): Record<string, string> {
  return Object.fromEntries(codes.map((cp) => [cp, postalCodeLabel(cp)]));
}

/** Commune d'une adresse : celle de son INSEE (préfixe de l'identifiant BAN) parmi les communes de son code postal, sinon le libellé du code postal. */
export function communeOfAddress(codePostal: string, identifiantBan?: string | null): string | null {
  const cs = communesForPostalCode(codePostal);
  if (cs.length === 0) return null;
  if (cs.length === 1) return cs[0].label;
  const insee = identifiantBan ? inseeFromIdentifiantBan(identifiantBan) : null;
  const hit = insee ? cs.find((c) => c.insee === insee) : null;
  return hit ? hit.label : postalCodeLabel(codePostal);
}

/**
 * Codes postaux dont la commune porte l'un des noms donnés (normalisés : accents, tirets, « st » indifférents).
 * Sert à écarter le bruit d'une capture : un nombre à 5 chiffres n'est un lieu que s'il est lu à côté du nom de SA commune.
 */
export function postalCodesWithMatchingName(candidates: readonly { codePostal: string; noms: readonly string[] }[]): string[] {
  return candidates
    .filter((c) => {
      const wanted = new Set(c.noms.map(normalizeSearch));
      return communesForPostalCode(c.codePostal).some((commune) => wanted.has(commune.search));
    })
    .map((c) => c.codePostal);
}
