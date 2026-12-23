import type { Metadata } from 'next';
import Link from 'next/link';
import { ContactForm } from '@/components/ContactForm';
import { Mail } from '@/components/legal/LegalPage';
import { COPY } from '@/lib/copy';
import { publicMetadata } from '@/lib/seo';
import { LEGAL } from '@/lib/legal';
import { getCurrentUser } from '@/lib/supabase-server';

// Indexation : suit NEXT_PUBLIC_INDEXING_ENABLED (lib/seo.ts), noindex par défaut.
export const metadata: Metadata = publicMetadata({ path: '/contact', ...COPY.meta.contact });

// Dépend de la session (pré-remplissage de l'e-mail) : rendue à chaque requête.
export const dynamic = 'force-dynamic';

export default async function Page() {
  const C = COPY.contactForm;
  const user = await getCurrentUser();
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 sm:py-16" data-testid="contact-page">
      <h1 className="text-3xl font-extrabold text-ink">{C.title}</h1>
      <p className="mt-4 leading-relaxed text-ink-secondary">{C.intro}</p>

      <ContactForm defaultEmail={user?.email ?? ''} />

      <section aria-labelledby="contact-repli" className="mt-12 rounded-lg border border-border bg-card p-5" data-testid="contact-fallback">
        <h2 id="contact-repli" className="text-lg font-extrabold text-ink">Écrire directement</h2>
        <p className="mt-2 leading-relaxed text-ink-secondary">
          {C.fallbackLead} <Mail address={LEGAL.contact} />
        </p>
        <p className="mt-2 leading-relaxed text-ink-secondary">
          {C.privacyLead}{' '}
          <Link href="/confidentialite#formulaire-contact" className="font-bold text-primary underline">{C.privacyLink}</Link>.
        </p>
      </section>

      <Link href="/" className="mt-12 inline-flex min-h-[44px] items-center text-sm font-bold text-primary hover:underline">
        {COPY.legalPlaceholder.back}
      </Link>
    </main>
  );
}
