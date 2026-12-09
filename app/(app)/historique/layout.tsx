import type { Metadata } from 'next';
import { COPY } from '@/lib/copy';
import { PRIVATE_PAGE_ROBOTS } from '@/lib/seo';

// Page de composant client : les métadonnées sont portées par ce layout. Jamais indexée (lib/seo.ts).
export const metadata: Metadata = {
  title: COPY.meta.history.title,
  description: COPY.meta.history.description,
  robots: PRIVATE_PAGE_ROBOTS,
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
