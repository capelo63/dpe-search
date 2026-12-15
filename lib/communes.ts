import raw from './communes-data.json' with { type: 'json' };
import { normalizeSearch } from './communes-text';
import { MARSEILLE_CODES_POSTAUX, isMarseillePostalCode } from './arrondissements';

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
  for (const [codePostal, insee, label] of (raw as Data).rows) {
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
