import type { Metadata } from 'next';
import { JsonLd } from '@/components/JsonLd';
import { publicMetadata } from '@/lib/seo';
import { getCurrentUser } from '@/lib/supabase-server';
import { HomeHero } from '@/components/HomeHero';
import { Button } from '@/components/ui/Button';
import { Highlight } from '@/components/ui/Highlight';
import { COPY } from '@/lib/copy';
import { lireQuotaRecherches } from '@/lib/quota-email';
import { essaiSansCompteOuvert } from '@/lib/essai-sans-compte';

export const metadata: Metadata = publicMetadata({ path: '/', title: COPY.meta.title, description: COPY.meta.description, titreComplet: true });

// Page publique (cf. lib/supabase-middleware.ts) : un visiteur déconnecté
// doit pouvoir l'ouvrir sans être redirigé vers /login. Seul le formulaire
// de recherche (HomeHero, Server Component ici -> Client Component) a
// besoin de savoir si l'utilisateur est connecté, pour décider où mène le
// clic sur "Trouver les adresses".
export default async function Home() {
  const user = await getCurrentUser();
  // Recherches gratuites restantes (compte connecté seulement ; compteur illisible : rien n'est affiché).
  const quota = user ? await lireQuotaRecherches(user) : null;
  const essai = !user && essaiSansCompteOuvert();

  return (
    <main className="mx-auto max-w-6xl px-6 py-12 sm:py-16">
      <JsonLd />
      <HomeHero isAuthenticated={!!user} essai={essai} quotaEpuise={quota && quota.restantes === 0 ? { limite: quota.limite, renouvellement: quota.renouvellement } : null} />
      {quota && quota.restantes > 0 && (
        <p data-testid="home-quota" className="mt-6 text-center text-sm font-bold text-ink">
          {COPY.quota.restantes(quota.restantes)}
        </p>
      )}

      <section id="comment-ca-marche" className="mt-20 scroll-mt-20 sm:mt-28">
        <h2 className="text-center text-2xl font-extrabold leading-snug text-ink sm:text-3xl">
          Comment ça marche, <Highlight>en 3 minutes</Highlight>
        </h2>
        <div className="mt-10 grid gap-6 sm:grid-cols-3">
          {COPY.home.steps.map((step, i) => (
            <div key={step} className="rounded-card border border-border bg-card p-6">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-extrabold text-primary-foreground">
                {i + 1}
              </span>
              <p className="mt-4 font-extrabold text-ink">{step}</p>
            </div>
          ))}
        </div>
        <p data-testid="home-couverture" className="mt-6 text-center text-xs text-muted-foreground">
          {COPY.home.couverture}
        </p>
      </section>

      <section className="mt-16 rounded-card bg-ink px-6 py-10 text-center text-white sm:mt-20 sm:px-10">
        <p className="text-xl font-extrabold">5 recherches gratuites par mois</p>
        <p className="mx-auto mt-2 max-w-md text-sm text-white/80">
          Sans carte bancaire.{essai && ` ${COPY.essai.encart}`}
        </p>
        <div className="mt-6 flex justify-center">
          <Button variant="highlight" href="/recherche">
            Essayer maintenant
          </Button>
        </div>
      </section>
    </main>
  );
}
