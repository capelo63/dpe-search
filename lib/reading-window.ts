/**
 * Fenêtre de lecture de la conso (kWh/m²/an) et du GES (kg CO₂/m²/an) : [n − 0,5 ; n + 1,0[.
 *
 * Une annonce affiche un entier ; l'ADEME stocke des décimales. Selon le portail, l'entier est
 * ARRONDI (148,4 → 148) ou TRONQUÉ (148,9 → 148) : la valeur réelle est donc dans [n − 0,5 ; n + 1[.
 * Cas réel qui a motivé la règle : annonce Bien'ici 148 / 32, DPE 2613E1359986W à 148,9 / 32,1 —
 * hors de l'ancienne fenêtre ±0,5, donc jamais remonté.
 *
 * UNE seule définition, utilisée par la requête ADEME (lib/ademe.ts) ET par le scoring
 * (lib/scoring.ts) : une ligne remontée par la requête est toujours « confirmée » par le scoring.
 */
export const READING_BELOW = 0.5;
export const READING_ABOVE = 1.0;
/** Marge minuscule : une valeur pile à la borne basse (171,5) ne doit pas être exclue par une comparaison décimale. */
export const READING_EPSILON = 0.001;

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Bornes de la fenêtre pour une valeur affichée n : [min inclus ; max exclu[. */
export function readingWindow(n: number): { min: number; max: number } {
  return { min: round3(n - READING_BELOW), max: round3(n + READING_ABOVE) };
}

/** `value` est-elle compatible avec la valeur affichée `n` (arrondie ou tronquée) ? */
export function inReadingWindow(value: number, n: number): boolean {
  const { min, max } = readingWindow(n);
  return value >= min - 1e-6 && value < max - 1e-6;
}

/**
 * Clause de requête ADEME (Lucene/data-fair) : `[min TO max}` — borne haute EXCLUE (vérifié sur
 * l'API réelle : `}` est accepté et équivaut à `< max`).
 */
export function readingRangeClause(field: string, n: number): string {
  const { min, max } = readingWindow(n);
  return `${field}:[${round3(min - READING_EPSILON)} TO ${max}}`;
}
