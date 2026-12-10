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

/**
 * SAISIE (champ de formulaire, JSON de l'API, brouillon) → entier valide, sinon `undefined`. Espaces tolérés
 * (« 7 415 »), virgule ou point décimal ARRONDIS à l'entier (« 7415,4 » → 7415 : l'annonce affiche un entier, et le
 * rapprochement avec l'ADEME se fait à ±1 kWh/an). Jamais de notation scientifique ni de signe.
 */
export function normalizeEnergieFinale(raw: unknown): number | undefined {
  let n: number;
  if (typeof raw === 'number') n = raw;
  else if (typeof raw === 'string') {
    const t = raw.replace(/[\s  ]/g, '').replace(',', '.');
    if (!/^\d{1,6}(\.\d{1,3})?$/.test(t)) return undefined;
    n = Number(t);
  } else return undefined;
  if (!Number.isFinite(n)) return undefined;
  const r = Math.round(n);
  return isEnergieFinaleValide(r) ? r : undefined;
}

/** Lien de reprise (`rf`) : STRICT — l'application n'y écrit qu'un entier ; tout le reste est une falsification. */
export function parseEnergieFinaleStrict(raw: string): number | undefined {
  if (!/^\d{3,6}$/.test(raw)) return undefined;
  const n = Number(raw);
  return isEnergieFinaleValide(n) ? n : undefined;
}
