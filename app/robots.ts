import type { MetadataRoute } from 'next';
import { robotsRules } from '@/lib/seo';

// Tout interdit tant que NEXT_PUBLIC_INDEXING_ENABLED n'est pas « true » (lib/seo.ts).
export default function robots(): MetadataRoute.Robots {
  return robotsRules();
}
