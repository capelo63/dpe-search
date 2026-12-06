'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { parseAnnonce } from '@/lib/parse-annonce';
import { writeRechercheDraft } from '@/lib/recherche-draft';
import { Button } from '@/components/ui/Button';
import { Highlight } from '@/components/ui/Highlight';
import { COPY } from '@/lib/copy';

const PLACEHOLDER_ANNONCE = `Bel appartement traversant au 2e étage d'une résidence calme.
DPE : conso 296 kWh/m²/an, émissions 54 kg CO2/m²/an.
Surface 72 m², Marseille 8e.`;

/**
 * "/" est public (cf. lib/supabase-middleware.ts) : un visiteur déconnecté
 * peut coller son annonce, mais pas lancer la recherche sans compte. Le
 * brouillon (sessionStorage, lib/recherche-draft.ts) est sauvegardé avant
 * de rediriger vers /login dans les deux cas — connecté ou non — pour que
 * /recherche le retrouve ensuite, soit immédiatement, soit après le retour
 * du lien magique (next=/recherche, cf. /auth/callback).
 */
export function HomeHero({ isAuthenticated }: { isAuthenticated: boolean }) {
  const router = useRouter();
  const [text, setText] = useState('');

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = parseAnnonce(text);
    writeRechercheDraft({ raw: text, parsed });

    if (!isAuthenticated) {
      // "connexion-requise" : clé connue de lib/login-messages.ts, jamais un
      // texte libre (cf. lib/login-messages.ts pour le pourquoi).
      router.push(`/login?next=${encodeURIComponent('/recherche')}&message=connexion-requise`);
      return;
    }

    router.push('/recherche');
  }

  return (
    <section className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
      <div>
        <p className="text-sm font-extrabold uppercase tracking-wide text-primary">
          {COPY.home.eyebrow}
        </p>
        <h1 className="mt-3 text-4xl font-extrabold leading-snug text-ink sm:text-5xl">
          <span lang="en">
            {COPY.home.h1Before}
            <Highlight>{COPY.home.h1Highlight}</Highlight>
            {COPY.home.h1After}
          </span>
        </h1>
        <p lang="en" className="mt-3 text-2xl font-extrabold text-ink">
          {COPY.home.answer}
        </p>
        <p className="mt-5 text-lg text-ink-secondary">{COPY.home.explainer}</p>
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
            {COPY.home.cta}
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
  );
}
