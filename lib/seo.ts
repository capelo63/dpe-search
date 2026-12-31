import type { Metadata, MetadataRoute } from 'next';
import { BRAND_NAME, BRAND_URL } from '@/lib/brand';
import { COPY } from '@/lib/copy';

/**
 * Interrupteur d'indexation (NEXT_PUBLIC_INDEXING_ENABLED=true pour l'ouvrir ; désactivé par
 * défaut). Désactivé : balise noindex sur toutes les pages + robots.txt qui interdit tout.
 * Activé : indexation autorisée pour les pages publiques + sitemap.xml. Variable NEXT_PUBLIC_*,
 * lue à la compilation : redéployer après changement.
 */
export const INDEXING_ENABLED = process.env.NEXT_PUBLIC_INDEXING_ENABLED === 'true';

/** Pages jamais indexées, même indexation ouverte (parcours, données de l'utilisateur, connexion). */
export const NEVER_INDEXED_PATHS = ['/recherche', '/shortlist', '/historique', '/biens', '/login', '/auth', '/logout', '/api'];

/**
 * Pages publiques du plan du site, avec la date du dernier changement de leur contenu visible.
 * À mettre à jour à la main quand le texte d'une page change (jamais la date du jour calculée).
 */
export const SITEMAP_PAGES = [
  { path: '/', modifie: '2026-12-31' },
  { path: '/comment-ca-marche', modifie: '2026-12-31' },
  { path: '/mentions-legales', modifie: '2026-12-17' },
  { path: '/confidentialite', modifie: '2026-12-31' },
  { path: '/cgu', modifie: '2026-12-19' },
  { path: '/contact', modifie: '2026-12-18' },
] as const;

/** Image de partage, générée au build par app/opengraph-image.tsx. */
export const OG_IMAGE = { url: '/opengraph-image', width: 1200, height: 630, alt: `${BRAND_NAME} — ${COPY.home.answer}` };

/**
 * Métadonnées d'une page publique : titre, description, canonique, Open Graph et Twitter. Une page qui
 * déclare openGraph remplace entièrement celui du layout : tout est donc répété ici, image comprise.
 * `titreComplet` : le titre est utilisé tel quel (accueil), sans le suffixe de marque.
 */
export function publicMetadata({ path, title, description, titreComplet = false }: { path: string; title: string; description: string; titreComplet?: boolean }): Metadata {
  const complet = titreComplet ? title : `${title} — ${BRAND_NAME}`;
  return {
    title: titreComplet ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: { type: 'website', siteName: BRAND_NAME, locale: 'fr_FR', url: path, title: complet, description, images: [OG_IMAGE] },
    twitter: { card: 'summary_large_image', title: complet, description, images: [OG_IMAGE] },
  };
}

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
  return SITEMAP_PAGES.map(({ path, modifie }) => ({ url: `${BRAND_URL}${path === '/' ? '' : path}`, lastModified: modifie }));
}
