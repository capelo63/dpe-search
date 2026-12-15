import { toTitleCase } from './format-address';

// Texte des communes : fonctions pures (aucune donnée), partagées par le script de génération
// (scripts/build-communes.ts), la table (lib/communes.ts) et les tests.

/**
 * Normalisation pour la recherche : minuscules, sans accents, tirets et apostrophes en espaces, « st » / « ste »
 * développés en « saint » / « sainte » (la base La Poste abrège), espaces réduits.
 * « Saint-Étienne », « ST ETIENNE » et « saint etienne » donnent la même clé.
 */
export function normalizeSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[-'’_.,]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w === 'st' ? 'saint' : w === 'ste' ? 'sainte' : w))
    .join(' ');
}

const ARRONDISSEMENT_CITIES: { name: string; min: number; max: number }[] = [
  { name: 'Paris', min: 75101, max: 75120 },
  { name: 'Lyon', min: 69381, max: 69389 },
  { name: 'Marseille', min: 13201, max: 13216 },
];

/** « Marseille 4e », « Paris 1er » : le numéro d'arrondissement vient de l'INSEE (13204 → 4, 75115 → 15). */
export function arrondissementLabel(insee: string): string | null {
  const n = Number(insee);
  const city = ARRONDISSEMENT_CITIES.find((c) => n >= c.min && n <= c.max);
  if (!city) return null;
  const num = n - city.min + 1;
  return `${city.name} ${num}${num === 1 ? 'er' : 'e'}`;
}

/**
 * Libellé d'affichage d'une commune à partir du nom La Poste (majuscules, sans accents ni tirets) :
 * « ST FELIX » → « Saint-Félix » n'est pas récupérable (accents perdus) mais « Saint-Felix » est lisible ;
 * « L ABERGEMENT DE VAREY » → « L'Abergement de Varey ». Les arrondissements de Paris, Lyon et Marseille
 * donnent « Paris 15e », « Lyon 3e », « Marseille 4e ».
 */
export function communeLabel(insee: string, rawName: string): string {
  const arr = arrondissementLabel(insee);
  if (arr) return arr;
  const words = rawName
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w === 'ST' ? 'SAINT' : w === 'STE' ? 'SAINTE' : w));
  // « L ABERGEMENT » → « L'ABERGEMENT » (article élidé réduit à une lettre par la base La Poste).
  const merged: string[] = [];
  for (let i = 0; i < words.length; i++) {
    if ((words[i] === 'L' || words[i] === 'D') && i < words.length - 1) merged.push(`${words[i]}'${words[++i]}`);
    else merged.push(words[i]);
  }
  // « SAINT FELIX » → « SAINT-FELIX » : Saint(e) est toujours lié au mot qui suit dans un nom de commune.
  const out: string[] = [];
  for (let i = 0; i < merged.length; i++) {
    if ((merged[i] === 'SAINT' || merged[i] === 'SAINTE') && i < merged.length - 1) out.push(`${merged[i]}-${merged[++i]}`);
    else out.push(merged[i]);
  }
  return toTitleCase(out.join(' '));
}
