import type { ReactNode } from 'react';
import Link from 'next/link';
import { COPY } from '@/lib/copy';

export type LegalSection = { id: string; title: string; body: ReactNode };

const H2 = 'scroll-mt-24 text-xl font-extrabold text-ink';
export const P = ({ children }: { children: ReactNode }) => <p className="mt-3 leading-relaxed text-ink-secondary">{children}</p>;
export const UL = ({ children }: { children: ReactNode }) => <ul className="mt-3 list-disc space-y-2 pl-6 leading-relaxed text-ink-secondary marker:text-muted-foreground">{children}</ul>;
export const B = ({ children }: { children: ReactNode }) => <strong className="font-bold text-ink">{children}</strong>;
export const Mail = ({ address }: { address: string }) => (
  <a href={`mailto:${address}`} className="font-bold text-primary underline break-words">{address}</a>
);

/**
 * Gabarit des pages légales : titre, introduction, sommaire (ancres) puis sections numérotées ou non.
 * Mobile d'abord : colonne unique de 3xl max, tableaux défilants horizontalement si besoin.
 */
export function LegalPage({
  title,
  intro,
  sections,
  numbered = false,
  testId,
}: {
  title: string;
  intro: ReactNode;
  sections: LegalSection[];
  numbered?: boolean;
  testId: string;
}) {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 sm:py-16" data-testid={testId}>
      <h1 className="text-3xl font-extrabold text-ink">{title}</h1>
      <div className="mt-4 text-ink-secondary">{intro}</div>

      <nav aria-label="Sommaire" className="mt-8 rounded-lg border border-border bg-card p-5" data-testid="legal-toc">
        <p className="text-sm font-extrabold uppercase tracking-wide text-muted-foreground">Sommaire</p>
        <ol className="mt-2 space-y-1">
          {sections.map((s, i) => (
            <li key={s.id}>
              <a href={`#${s.id}`} className="inline-flex min-h-[44px] items-center text-primary hover:underline sm:min-h-0">
                {numbered ? `${i + 1}. ` : ''}{s.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="mt-10 space-y-10">
        {sections.map((s, i) => (
          <section key={s.id} id={s.id} aria-labelledby={`${s.id}-titre`}>
            <h2 id={`${s.id}-titre`} className={H2}>{numbered ? `${i + 1}. ` : ''}{s.title}</h2>
            {s.body}
          </section>
        ))}
      </div>

      <Link href="/" className="mt-12 inline-flex min-h-[44px] items-center text-sm font-bold text-primary hover:underline">
        {COPY.legalPlaceholder.back}
      </Link>
    </main>
  );
}
