import type { Metadata, MetadataRoute } from 'next';
import { BRAND_URL } from '@/lib/brand';

/**
 * Interrupteur d'indexation (NEXT_PUBLIC_INDEXING_ENABLED=true pour l'ouvrir ; désactivé par
 * défaut). Désactivé : balise noindex sur toutes les pages + robots.txt qui interdit tout.
 * Activé : indexation autorisée pour les pages publiques + sitemap.xml. Variable NEXT_PUBLIC_*,
 * lue à la compilation : redéployer après changement.
 */
export const INDEXING_ENABLED = process.env.NEXT_PUBLIC_INDEXING_ENABLED === 'true';

/** Pages jamais indexées, même indexation ouverte (parcours, données de l'utilisateur, connexion). */
export const NEVER_INDEXED_PATHS = ['/recherche', '/shortlist', '/historique', '/login', '/auth', '/logout', '/api'];

/** Pages du sitemap (indexation ouverte seulement) : accueil, comment ça marche, pages légales. */
export const SITEMAP_PATHS = ['/', '/comment-ca-marche', '/mentions-legales', '/confidentialite', '/conditions-utilisation'];

const NOINDEX = { index: false, follow: false } as const;

/** Balise robots du site : noindex partout tant que l'indexation est fermée. */
export function siteRobots(enabled: boolean = INDEXING_ENABLED): Metadata['robots'] {
  return enabled ? { index: true, follow: true } : NOINDEX;
}

/** Pages privées / parcours : toujours noindex, quelle que soit la variable. */
export const PRIVATE_PAGE_ROBOTS: Metadata['robots'] = NOINDEX;

export function robotsRules(enabled: boolean = INDEXING_ENABLED): MetadataRoute.Robots {
  if (!enabled) return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: { userAgent: '*', allow: '/', disallow: NEVER_INDEXED_PATHS.map((p) => `${p}`) },
    sitemap: `${BRAND_URL}/sitemap.xml`,
  };
}

export function sitemapEntries(enabled: boolean = INDEXING_ENABLED): MetadataRoute.Sitemap {
  if (!enabled) return [];
  return SITEMAP_PATHS.map((p) => ({ url: `${BRAND_URL}${p === '/' ? '' : p}` }));
}
