/**
 * Forme canonique d'une adresse e-mail, pour rapprocher les alias d'une même boîte (quota de recherches gratuites).
 * Règles, et rien d'autre : minuscules et espaces retirés ; « +étiquette » supprimée (tous les domaines) ; pour gmail.com
 * et googlemail.com, points de la partie locale supprimés et domaine ramené à gmail.com. `null` : adresse invalide.
 */
export function normaliserEmail(email: unknown): string | null {
  if (typeof email !== 'string' || email.length > 320) return null;
  const parts = email.replace(/\s+/g, '').toLowerCase().split('@');
  if (parts.length !== 2) return null;
  let [local, domaine] = parts;
  if (!/^[^.]+(\.[^.]+)+$/.test(domaine)) return null;
  local = local.split('+')[0];
  if (domaine === 'googlemail.com') domaine = 'gmail.com';
  if (domaine === 'gmail.com') local = local.replace(/\./g, '');
  return local ? `${local}@${domaine}` : null;
}
