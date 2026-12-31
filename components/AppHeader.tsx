import Link from 'next/link';
import { headers } from 'next/headers';
import { getCurrentUser } from '@/lib/supabase-server';
import { Button } from '@/components/ui/Button';
import { Logo } from '@/components/ui/Logo';
import { HeaderMenu } from '@/components/HeaderMenu';

/**
 * Nav minimale partagée (toutes les pages, cf. app/layout.tsx). Async (Server
 * Component) : affiche l'email de l'utilisateur connecté + déconnexion.
 * Rendue aussi sur /login (pas de session à ce moment-là) : getCurrentUser()
 * renvoie alors `null`, et "Connexion" est masqué sur cette page précise
 * (le formulaire de connexion est déjà affiché, le bouton serait redondant)
 * — x-pathname vient de lib/supabase-middleware.ts, seul moyen pour un
 * Server Component monté depuis le layout partagé de connaître la route.
 */
export async function AppHeader() {
  const user = await getCurrentUser();
  const pathname = (await headers()).get('x-pathname');
  const isLoginPage = pathname === '/login';

  return (
    <header className="relative border-b border-border">
      {/* Sous 400 px, marges réduites (et logo plus petit sous 360 px) : logo, « Connexion » et « Menu » sur une rangée. */}
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-2 gap-y-2 px-6 py-4 max-[399px]:px-4 max-[359px]:px-3 sm:gap-x-4">
        <Logo href="/" className="text-lg max-[359px]:text-[15px]" />
        <nav aria-label="Navigation principale" className="hidden flex-wrap items-center justify-end gap-x-4 gap-y-2 text-sm font-bold sm:flex">
          {user && (
            <Link href="/historique" className="inline-flex min-h-[44px] items-center text-ink-secondary hover:text-ink">
              Mes recherches
            </Link>
          )}
          {user && (
            <Link href="/biens" className="inline-flex min-h-[44px] items-center text-ink-secondary hover:text-ink">
              Mes biens
            </Link>
          )}
          <Link href="/#comment-ca-marche" className="inline-flex min-h-[44px] items-center text-ink-secondary hover:text-ink">
            Comment ça marche
          </Link>
          {user ? (
            <div className="flex items-center gap-3">
              <span className="text-ink-secondary">{user.email}</span>
              <form action="/logout" method="POST">
                <Button variant="secondary" type="submit" className="px-4 py-2 text-sm">
                  Se déconnecter
                </Button>
              </form>
            </div>
          ) : (
            !isLoginPage && (
              <Button variant="secondary" href="/login" className="px-5 py-2">
                Connexion
              </Button>
            )
          )}
        </nav>
        <HeaderMenu connecte={!!user} email={user?.email ?? null} />
      </div>
    </header>
  );
}
