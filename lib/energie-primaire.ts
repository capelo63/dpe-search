/**
 * Consommation en énergie primaire : recalcul avec les différents coefficients de l'électricité.
 *
 * Le coefficient d'énergie primaire de l'électricité change au fil des arrêtés (2,3 jusqu'à fin 2025, 1,9 depuis le
 * 1er janvier 2026, 1,7 annoncé au 1er janvier 2027). Une annonce peut afficher la valeur calculée avec l'un ou l'autre,
 * et la base ADEME peut changer de coefficient. Les émissions de GES ne dépendent pas de ce coefficient.
 *
 * On part de l'énergie finale de chaque ligne : primaire = finale + (coefficient − 1) × électricité finale. Le coefficient
 * réellement utilisé par la base est DÉTECTÉ ligne par ligne, jamais supposé. Fichier sans dépendance (partagé avec le
 * navigateur par lib/scoring.ts).
 */
import { inReadingWindow, readingWindow } from './reading-window';

/** Coefficients reconnus. Un nouvel arrêté s'ajoute ici. */
export const COEFFICIENTS_ELECTRICITE = [2.3, 1.9, 1.7] as const;

/** Écart accepté entre le coefficient calculé sur la ligne et un coefficient de la liste (arrondis de la base). */
export const TOLERANCE_COEFFICIENT = 0.03;

/** Champs ADEME nécessaires au recalcul (en plus des champs habituels). */
export const CHAMPS_ENERGIE = [
  'conso_5_usages_ep',
  'type_energie_n1',
  'conso_5_usages_ef_energie_n1',
  'type_energie_n2',
  'conso_5_usages_ef_energie_n2',
  'type_energie_n3',
  'conso_5_usages_ef_energie_n3',
] as const;

export type LigneEnergie = {
  conso_5_usages_par_m2_ep?: number | string | null;
  conso_5_usages_ep?: number | string | null;
  conso_5_usages_ef?: number | string | null;
  type_energie_n1?: string | null;
  conso_5_usages_ef_energie_n1?: number | string | null;
  type_energie_n2?: string | null;
  conso_5_usages_ef_energie_n2?: number | string | null;
  type_energie_n3?: string | null;
  conso_5_usages_ef_energie_n3?: number | string | null;
};

const positif = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * Consommations (kWh/m²/an, une décimale comme la base) que la ligne aurait avec les AUTRES coefficients de la liste.
 * Vide si la ligne ne se recalcule pas : champs manquants, pas d'électricité, ou coefficient de la ligne non reconnu
 * (production photovoltaïque déduite, par exemple). La fenêtre de lecture habituelle reste alors seule.
 */
export function consosAutresCoefficients(l: LigneEnergie): number[] {
  const parM2 = positif(l.conso_5_usages_par_m2_ep);
  const primaire = positif(l.conso_5_usages_ep);
  const finale = positif(l.conso_5_usages_ef);
  const energies = [
    [l.type_energie_n1, l.conso_5_usages_ef_energie_n1],
    [l.type_energie_n2, l.conso_5_usages_ef_energie_n2],
    [l.type_energie_n3, l.conso_5_usages_ef_energie_n3],
  ] as const;
  const electricite = energies.reduce((s, [type, v]) => s + (/lectricit/i.test(type ?? '') ? positif(v) : 0), 0);
  if (!parM2 || !primaire || !finale || !electricite) return [];
  const coefficient = 1 + (primaire - finale) / electricite;
  const reconnu = COEFFICIENTS_ELECTRICITE.find((c) => Math.abs(c - coefficient) <= TOLERANCE_COEFFICIENT);
  if (reconnu === undefined) return [];
  const surface = primaire / parM2;
  return COEFFICIENTS_ELECTRICITE.filter((c) => c !== reconnu).map((c) => Math.round(((finale + (c - 1) * electricite) / surface) * 10) / 10);
}

/** La valeur affichée `n` correspond-elle à la ligne recalculée avec un autre coefficient ? */
export function correspondApresRecalcul(l: LigneEnergie, n: number): boolean {
  return consosAutresCoefficients(l).some((v) => inReadingWindow(v, n));
}

/**
 * Plage des valeurs STOCKÉES qui peuvent correspondre à une valeur affichée `n` après recalcul : extrêmes atteints par un
 * logement tout électrique. [min inclus ; max exclu[.
 */
export function fenetreRecalcul(n: number): { min: number; max: number } {
  const rapport = Math.min(...COEFFICIENTS_ELECTRICITE) / Math.max(...COEFFICIENTS_ELECTRICITE);
  const { min, max } = readingWindow(n);
  return { min: Math.floor(min * rapport * 1000) / 1000, max: Math.ceil((max / rapport) * 1000) / 1000 };
}

export function estDansFenetreRecalcul(valeur: number, n: number): boolean {
  const { min, max } = fenetreRecalcul(n);
  return valeur >= min && valeur < max;
}
