import Link from 'next/link';
import { COPY } from '@/lib/copy';
import { CONTACT_EMAIL } from '@/lib/site-config';

/** Page légale provisoire « en cours de rédaction » (le texte définitif sera fourni). */
export function LegalPlaceholder({ title, showContact = false }: { title: string; showContact?: boolean }) {
  const P = COPY.legalPlaceholder;
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-2xl font-extrabold text-ink">{title}</h1>
      <p className="mt-4 text-sm font-bold text-ink-secondary" data-testid="legal-placeholder">{P.status}</p>
      <p className="mt-1 text-sm text-muted-foreground">{P.detail}</p>
      {showContact && CONTACT_EMAIL && (
        <p className="mt-4 text-sm text-ink-secondary">
          {P.contactIntro}{' '}
          <a href={`mailto:${CONTACT_EMAIL}`} className="font-bold text-primary underline">{CONTACT_EMAIL}</a>
        </p>
      )}
      <Link href="/" className="mt-8 inline-flex min-h-[44px] items-center text-sm font-bold text-primary hover:underline">
        {P.back}
      </Link>
    </main>
  );
}
