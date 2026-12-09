import { cleanRechercheNext } from '@/lib/resume-criteria';

// Cible par défaut quand `next` est absent ou invalide : /recherche a du
// sens dans tous les cas d'usage actuels de ce paramètre (middleware
// redirigeant vers /login, ou HomeHero avant de lancer une recherche).
const SAFE_NEXT_FALLBACK = '/recherche';

/**
 * Valide un paramètre `next` reçu d'une URL (login?next=…, callback?next=…) :
 * ne doit jamais pouvoir mener hors du site. Un chemin interne valide :
 * - commence par un seul "/" (pas "//", qui est une URL protocole-relative
 *   suivie vers un domaine externe par le navigateur) ;
 * - ne contient aucun schéma/domaine, ce qui est déjà exclu en exigeant un
 *   premier caractère "/" ;
 * - ne contient aucun antislash : certains navigateurs/parsers normalisent
 *   "\" en "/", ce qui permettrait de déguiser une URL protocole-relative
 *   (ex. "/\evil.com" traité comme "//evil.com") en passant le test naïf
 *   "commence par un seul /".
 * Toute valeur qui ne respecte pas ces règles retombe sur /recherche.
 */
export function sanitizeNextPath(next: string | null | undefined): string {
  if (!next) return SAFE_NEXT_FALLBACK;
  if (next.includes('\\')) return SAFE_NEXT_FALLBACK;
  if (!next.startsWith('/') || next.startsWith('//')) return SAFE_NEXT_FALLBACK;
  // /recherche porte les critères d'une recherche en attente : liste blanche + valeurs validées.
  return cleanRechercheNext(next);
}

/**
 * Après une connexion réussie vers /recherche, ajoute `connecte=1` : le parcours sait alors qu'il s'agit
 * d'un retour de connexion (reprise automatique d'une recherche en attente, ou retour à l'accueil).
 * Les autres destinations sont laissées telles quelles.
 */
export function withConnected(path: string): string {
  const [pathname, query = ''] = path.split('?');
  if (pathname !== '/recherche') return path;
  const params = new URLSearchParams(query);
  params.set('connecte', '1');
  return `${pathname}?${params.toString()}`;
}
