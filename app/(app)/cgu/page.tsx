import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { CGU } from '@/components/legal/content';
import { COPY } from '@/lib/copy';

// Indexation : suit NEXT_PUBLIC_INDEXING_ENABLED (robots hérité de app/layout.tsx, lib/seo.ts), noindex par défaut.
export const metadata: Metadata = {
  title: COPY.meta.terms.title,
  description: COPY.meta.terms.description,
};

export default function Page() {
  return <LegalPage testId="legal-page" title={CGU.title} intro={CGU.intro} sections={CGU.sections} numbered />;
}
