import Link from 'next/link';
import { headers } from 'next/headers';
import { getCurrentUser } from '@/lib/supabase-server';
import { Button } from '@/components/ui/Button';
import { Logo } from '@/components/ui/Logo';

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
    <header className="border-b border-border">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-6 py-4">
        <Logo href="/" className="text-lg" />
        <nav aria-label="Navigation principale" className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2 text-sm font-bold">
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
          <Link href="/#comment-ca-marche" className="hidden min-h-[44px] items-center text-ink-secondary hover:text-ink sm:inline-flex">
            Comment ça marche
          </Link>
          {user ? (
            <div className="flex items-center gap-3">
              <span className="hidden text-ink-secondary sm:inline">{user.email}</span>
              <form action="/logout" method="POST">
                <Button variant="secondary" type="submit" className="px-4 py-2 text-xs sm:text-sm">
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
      </div>
    </header>
  );
}
