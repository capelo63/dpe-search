import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { MENTIONS } from '@/components/legal/content';
import { COPY } from '@/lib/copy';

// Indexation : suit NEXT_PUBLIC_INDEXING_ENABLED (robots hérité de app/layout.tsx, lib/seo.ts), noindex par défaut.
export const metadata: Metadata = {
  title: COPY.meta.legal.title,
  description: COPY.meta.legal.description,
};

export default function Page() {
  return <LegalPage testId="legal-page" title={MENTIONS.title} intro={MENTIONS.intro} sections={MENTIONS.sections} />;
}
