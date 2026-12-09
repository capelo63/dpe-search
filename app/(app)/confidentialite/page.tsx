import type { Metadata } from 'next';
import { LegalPlaceholder } from '@/components/LegalPlaceholder';
import { COPY } from '@/lib/copy';

// Contenu provisoire (texte à fournir). Indexation : suit NEXT_PUBLIC_INDEXING_ENABLED (lib/seo.ts), noindex par défaut.
export const metadata: Metadata = {
  title: COPY.meta.privacy.title,
  description: COPY.meta.privacy.description,
};

export default function Page() {
  return <LegalPlaceholder title={COPY.meta.privacy.title} showContact={false} />;
}
