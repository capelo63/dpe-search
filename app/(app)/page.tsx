'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { parseAnnonce } from '@/lib/parse-annonce';
import { writeRechercheDraft } from '@/lib/recherche-draft';
import { Button } from '@/components/ui/Button';
import { Highlight } from '@/components/ui/Highlight';
import { AdoptionBanner } from '@/components/AdoptionBanner';
import { BRAND_NAME, BRAND_SUBTITLE } from '@/lib/brand';

const PLACEHOLDER_ANNONCE = `Bel appartement traversant au 2e étage d'une résidence calme.
DPE : conso 296 kWh/m²/an, émissions 54 kg CO2/m²/an.
Surface 72 m², Marseille 8e.`;

const COMMENT_CA_MARCHE = [
  { title: 'Tu colles l’annonce', description: 'Le texte tel quel, copié depuis le site d’annonces.' },
  {
    title: 'On croise avec les données publiques',
    description: 'Diagnostics de performance énergétique et base nationale des bâtiments.',
  },
  { title: 'Tu compares les adresses', description: 'Une shortlist classée par probabilité, sur une carte.' },
];

export default function Home() {
  const router = useRouter();
  const [text, setText] = useState('');

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = parseAnnonce(text);
    writeRechercheDraft({ raw: text, parsed });
    router.push('/recherche');
  }

  return (
    <main className="mx-auto max-w-6xl px-6 py-12 sm:py-16">
      <AdoptionBanner />

      <section className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
        <div>
          <p className="text-sm font-extrabold uppercase tracking-wide text-primary">
            Pour les acheteurs et les curieux
          </p>
          <h1 className="mt-3 text-4xl font-extrabold leading-snug text-ink sm:text-5xl">
            L&apos;annonce n&apos;a pas d&apos;adresse. <Highlight>On la retrouve !</Highlight>
          </h1>
          <p className="mt-5 text-lg text-ink-secondary">
            Colle l&apos;annonce, réponds à trois questions sur le diagnostic énergétique, et vois les
            logements qui correspondent, sur une carte.
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="rounded-card border border-border bg-card p-6 shadow-hero sm:p-8"
        >
          <label htmlFor="annonce" className="mb-2 block text-sm font-bold text-ink">
            Colle ici le texte de l&apos;annonce
          </label>
          <textarea
            id="annonce"
            className="input min-h-[150px] resize-y"
            rows={6}
            placeholder={PLACEHOLDER_ANNONCE}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="mt-4">
            <Button type="submit" className="w-full">
              Trouver l&apos;adresse
            </Button>
          </div>
          <Link
            href="/recherche"
            className="mt-4 block text-center text-sm font-bold text-muted-foreground hover:underline"
          >
            Pas d&apos;annonce sous la main ? Saisis les infos à la main
          </Link>
        </form>
      </section>

      <section id="comment-ca-marche" className="mt-20 scroll-mt-20 sm:mt-28">
        <h2 className="text-center text-2xl font-extrabold leading-snug text-ink sm:text-3xl">
          Comment ça marche, <Highlight>en 3 minutes</Highlight>
        </h2>
        <div className="mt-10 grid gap-6 sm:grid-cols-3">
          {COMMENT_CA_MARCHE.map((step, i) => (
            <div key={step.title} className="rounded-card border border-border bg-card p-6">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-extrabold text-primary-foreground">
                {i + 1}
              </span>
              <p className="mt-4 font-extrabold text-ink">{step.title}</p>
              <p className="mt-1 text-sm text-muted-foreground">{step.description}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-16 rounded-card bg-ink px-6 py-10 text-center text-white sm:mt-20 sm:px-10">
        <p className="text-xl font-extrabold">5 recherches gratuites par mois</p>
        <p className="mx-auto mt-2 max-w-md text-sm text-white/80">
          Sans carte bancaire. Pour chercher sans limite : 9,90&nbsp;€ par mois, résiliable en un clic.
        </p>
        <div className="mt-6 flex justify-center">
          <Button variant="highlight" href="/recherche">
            Essayer maintenant
          </Button>
        </div>
      </section>

      <footer className="mt-16 border-t border-border pt-8 sm:mt-20">
        <p className="text-center text-sm font-bold text-ink">
          {BRAND_NAME} <span className="font-normal text-muted-foreground">— {BRAND_SUBTITLE}</span>
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
          <Link href="/mentions-legales" className="hover:text-foreground hover:underline">
            Mentions légales
          </Link>
          <Link href="/confidentialite" className="hover:text-foreground hover:underline">
            Confidentialité
          </Link>
          <Link href="/contact" className="hover:text-foreground hover:underline">
            Contact
          </Link>
        </div>
      </footer>
    </main>
  );
}
