import type { MetadataRoute } from 'next';
import { sitemapEntries } from '@/lib/seo';

// Vide tant que l'indexation est fermée (lib/seo.ts).
export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapEntries();
}
