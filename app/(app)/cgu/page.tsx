import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { cgu } from '@/components/legal/content';
import { essaiSansCompteOuvert } from '@/lib/essai-sans-compte';
import { COPY } from '@/lib/copy';
import { publicMetadata } from '@/lib/seo';

// Indexation : suit NEXT_PUBLIC_INDEXING_ENABLED (robots hérité de app/layout.tsx, lib/seo.ts), noindex par défaut.
export const metadata: Metadata = publicMetadata({ path: '/cgu', ...COPY.meta.terms });

export default function Page() {
  const texte = cgu(essaiSansCompteOuvert());
  return <LegalPage testId="legal-page" title={texte.title} intro={texte.intro} sections={texte.sections} numbered />;
}
