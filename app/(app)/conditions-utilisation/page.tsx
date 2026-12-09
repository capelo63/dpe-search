import type { Metadata } from 'next';
import { LegalPlaceholder } from '@/components/LegalPlaceholder';
import { COPY } from '@/lib/copy';

// Contenu provisoire (texte à fournir). Indexation : suit NEXT_PUBLIC_INDEXING_ENABLED (lib/seo.ts), noindex par défaut.
export const metadata: Metadata = {
  title: COPY.meta.terms.title,
  description: COPY.meta.terms.description,
};

export default function Page() {
  return <LegalPlaceholder title={COPY.meta.terms.title} showContact={false} />;
}
