import type { Metadata } from 'next';
import { LegalPlaceholder } from '@/components/LegalPlaceholder';
import { COPY } from '@/lib/copy';

// Contenu provisoire (texte à fournir). Indexation : suit NEXT_PUBLIC_INDEXING_ENABLED (lib/seo.ts), noindex par défaut.
export const metadata: Metadata = {
  title: COPY.meta.contact.title,
  description: COPY.meta.contact.description,
};

export default function Page() {
  return <LegalPlaceholder title={COPY.meta.contact.title} showContact={true} />;
}
