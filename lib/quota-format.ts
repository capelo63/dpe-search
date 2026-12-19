// Formatage des dates de renouvellement (fuseau Europe/Paris) : partagé entre le serveur et l'interface.

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** Parties (jour, mois, année) d'un instant, à Paris. */
function partiesParis(d: Date): { jour: number; mois: number; annee: number } {
  const p = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(d);
  const get = (t: string) => Number(p.find((x) => x.type === t)?.value);
  return { jour: get('day'), mois: get('month'), annee: get('year') };
}

/** « 1er janvier » (le premier du mois prend « er »), d'après un instant ISO. */
export function formatRenouvellement(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const { jour, mois } = partiesParis(d);
  return `${jour === 1 ? '1er' : jour} ${MOIS[mois - 1]}`;
}

/** « janvier » : mois seul d'un instant ISO, à Paris. */
export function moisDe(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return MOIS[partiesParis(d).mois - 1];
}

/**
 * Repli d'AFFICHAGE seulement (quand la base n'a pas fourni la date) : 1er du mois suivant à 00:00 Paris, d'après l'horloge de
 * Node. Jamais utilisé pour décider d'un quota (les périodes sont calculées par la base).
 */
export function premierDuMoisSuivant(now: Date = new Date()): string {
  const { mois, annee } = partiesParis(now);
  const m = mois === 12 ? 1 : mois + 1;
  const y = mois === 12 ? annee + 1 : annee;
  // Minuit à Paris = 00:00 UTC moins 2 h (heure d'été) ou 1 h (heure d'hiver) : on retient l'instant qui tombe bien le 1er à 00 h.
  for (const decalage of [2, 1]) {
    const c = new Date(Date.UTC(y, m - 1, 1) - decalage * 3600_000);
    const parts = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: 'numeric', day: 'numeric', hourCycle: 'h23' }).formatToParts(c);
    if (Number(parts.find((x) => x.type === 'day')?.value) === 1 && Number(parts.find((x) => x.type === 'hour')?.value) === 0) return c.toISOString();
  }
  return new Date(Date.UTC(y, m - 1, 1)).toISOString();
}
