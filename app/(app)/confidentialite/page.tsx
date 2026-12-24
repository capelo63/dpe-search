import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { CONFIDENTIALITE } from '@/components/legal/content';
import { COPY } from '@/lib/copy';
import { publicMetadata } from '@/lib/seo';

// Indexation : suit NEXT_PUBLIC_INDEXING_ENABLED (robots hérité de app/layout.tsx, lib/seo.ts), noindex par défaut.
export const metadata: Metadata = publicMetadata({ path: '/confidentialite', ...COPY.meta.privacy });

export default function Page() {
  return <LegalPage testId="legal-page" title={CONFIDENTIALITE.title} intro={CONFIDENTIALITE.intro} sections={CONFIDENTIALITE.sections} />;
}
