import Link from 'next/link';
import { getCurrentUser } from '@/lib/supabase-server';
import { HomeHero } from '@/components/HomeHero';
import { AdoptionBanner } from '@/components/AdoptionBanner';
import { Button } from '@/components/ui/Button';
import { Highlight } from '@/components/ui/Highlight';
import { BRAND_NAME, BRAND_SUBTITLE } from '@/lib/brand';

const COMMENT_CA_MARCHE = [
  { title: 'Tu colles l’annonce', description: 'Le texte tel quel, copié depuis le site d’annonces.' },
  {
    title: 'On croise avec les données publiques',
    description: 'Diagnostics de performance énergétique et base nationale des bâtiments.',
  },
  { title: 'Tu compares les adresses', description: 'Une shortlist classée par probabilité, sur une carte.' },
];

// Page publique (cf. lib/supabase-middleware.ts) : un visiteur déconnecté
// doit pouvoir l'ouvrir sans être redirigé vers /login. Seul le formulaire
// de recherche (HomeHero, Server Component ici -> Client Component) a
// besoin de savoir si l'utilisateur est connecté, pour décider où mène le
// clic sur "Trouver l'adresse".
export default async function Home() {
  const user = await getCurrentUser();

  return (
    <main className="mx-auto max-w-6xl px-6 py-12 sm:py-16">
      <AdoptionBanner />

      <HomeHero isAuthenticated={!!user} />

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
