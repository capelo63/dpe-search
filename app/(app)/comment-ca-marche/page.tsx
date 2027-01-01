import type { Metadata } from 'next';
import { Button } from '@/components/ui/Button';
import { Highlight } from '@/components/ui/Highlight';
import { COPY } from '@/lib/copy';
import { publicMetadata } from '@/lib/seo';
import { essaiSansCompteOuvert } from '@/lib/essai-sans-compte';
import { VISITEUR_ADRESSES_MAX } from '@/lib/limites';

// Page publique et indexable (quand l'indexation est ouverte, lib/seo.ts) : mêmes trois étapes que la
// section « Comment ça marche » de l'accueil (COPY.home.steps, texte inchangé).
export const metadata: Metadata = publicMetadata({ path: '/comment-ca-marche', ...COPY.meta.howItWorks });

export default function CommentCaMarchePage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 sm:py-16">
      <h1 className="text-center text-2xl font-extrabold leading-snug text-ink sm:text-3xl">
        Comment ça marche, <Highlight>en 3 minutes</Highlight>
      </h1>
      <ol className="mt-10 grid gap-6">
        {COPY.home.steps.map((step, i) => (
          <li key={step} className="flex items-start gap-4 rounded-card border border-border bg-card p-6">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-extrabold text-primary-foreground">
              {i + 1}
            </span>
            <p className="font-extrabold text-ink">{step}</p>
          </li>
        ))}
      </ol>
      <p data-testid="comment-quota" className="mt-8 text-center text-sm text-muted-foreground">
        5 recherches gratuites par mois civil, renouvelées le 1er de chaque mois. Une recherche n&apos;est décomptée que si on trouve au
        moins une adresse. Modifier les critères facultatifs d&apos;une recherche (surface, étage, année de construction, etc.) ne compte pas comme une
        nouvelle recherche, dans la limite de 10 par recherche et par mois ; changer la zone, la consommation, les émissions ou le type de bien
        en lance une nouvelle.
      </p>
      {essaiSansCompteOuvert() && (
        <p data-testid="comment-essai" className="mt-4 text-center text-sm text-muted-foreground">
          {COPY.essai.commentCaMarche(VISITEUR_ADRESSES_MAX)}
        </p>
      )}
      <p data-testid="comment-couverture" className="mt-4 text-center text-sm text-muted-foreground">
        {COPY.home.couverture}
      </p>
      <p data-testid="comment-sans-publicite" className="mt-4 text-center text-sm font-bold text-ink">
        {COPY.home.sansPublicite}
      </p>
      <div className="mt-10 flex justify-center">
        <Button variant="highlight" href="/recherche">
          {COPY.home.cta}
        </Button>
      </div>
    </main>
  );
}
