/**
 * Énergie finale annuelle (kWh/an, total) : UNE seule définition de la valeur valide, partagée par le schéma de la
 * route /api/queries, le parseur OCR, le brouillon (sessionStorage) et le lien de reprise (`rf`). Aucune contrainte SQL :
 * la validation applicative doit tout couvrir. Entier entre 200 et 100 000 (l'annonce affiche un entier).
 */
export const ENERGIE_FINALE_MIN = 200;
export const ENERGIE_FINALE_MAX = 100000;

export function isEnergieFinaleValide(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= ENERGIE_FINALE_MIN && n <= ENERGIE_FINALE_MAX;
}

/** Chaîne saisie → entier valide, sinon `undefined` (espaces et espaces insécables tolérés : « 7 415 »). */
export function parseEnergieFinaleSaisie(raw: unknown): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const t = raw.replace(/[\s  ]/g, '');
  if (!/^\d{3,6}$/.test(t)) return undefined;
  const n = Number(t);
  return isEnergieFinaleValide(n) ? n : undefined;
}
