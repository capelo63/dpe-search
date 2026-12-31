/**
 * Contrôle d'origine des requêtes qui modifient un état (anti-CSRF, en complément de SameSite=Lax) :
 * si l'en-tête Origin est présent et que son hôte diffère de l'hôte de la requête, la requête est refusée.
 * Sans Origin (appels serveur, curl, anciens navigateurs), on laisse passer. Comparer à l'hôte de la requête
 * (et non à une liste fixe) laisse fonctionner les previews, dont l'hôte diffère de la production.
 */
export function isCrossOrigin(origin: string | null, host: string | null): boolean {
  if (origin === null) return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return true; // « null » (contexte opaque) ou valeur illisible
  }
  return !host || originHost.toLowerCase() !== host.toLowerCase();
}

/** Méthodes qui modifient un état. */
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Chemins protégés par le contrôle d'origine (les POST sensibles de l'app). */
const GUARDED_PREFIXES = ['/api/queries', '/api/candidates', '/api/contact', '/api/connexion', '/api/visiteur', '/logout'];

export function needsOriginCheck(method: string, pathname: string): boolean {
  return UNSAFE_METHODS.has(method.toUpperCase()) && GUARDED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
