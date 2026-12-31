'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { COPY } from '@/lib/copy';

const LIEN = 'flex min-h-[44px] items-center text-ink-secondary hover:text-ink';

/**
 * En-tête sur petit écran (< 640 px) : un bouton « Menu » qui déplie les liens (motif « disclosure » : ce sont des liens
 * ordinaires, pas un menu d'application). Se ferme sur un lien, avec Échap, en touchant à côté ou quand le focus en sort.
 * Rendu seulement quand il est ouvert : aucun lien en double dans la page. Au-delà, AppHeader affiche la barre habituelle.
 */
export function HeaderMenu({ email, connecte }: { email: string | null; connecte: boolean }) {
  const [ouvert, setOuvert] = useState(false);
  const racine = useRef<HTMLDivElement>(null);
  const bouton = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const fermer = useCallback(() => setOuvert(false), []);

  useEffect(fermer, [pathname, fermer]); // « Retour » du navigateur, redirection

  useEffect(() => {
    if (!ouvert) return;
    const dehors = (e: Event) => {
      if (!racine.current?.contains(e.target as Node)) fermer();
    };
    const echap = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      fermer();
      bouton.current?.focus();
    };
    document.addEventListener('pointerdown', dehors);
    document.addEventListener('focusin', dehors);
    document.addEventListener('keydown', echap);
    return () => {
      document.removeEventListener('pointerdown', dehors);
      document.removeEventListener('focusin', dehors);
      document.removeEventListener('keydown', echap);
    };
  }, [ouvert, fermer]);

  return (
    <div ref={racine} className="sm:hidden">
      <button
        ref={bouton}
        type="button"
        aria-expanded={ouvert}
        aria-controls="menu-entete"
        onClick={() => setOuvert((v) => !v)}
        className="inline-flex min-h-[44px] items-center gap-2 rounded-full border-2 border-ink px-4 text-sm font-bold text-ink hover:bg-ink/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <span aria-hidden="true">{ouvert ? '✕' : '☰'}</span>
        {COPY.entete.menu}
      </button>
      {/* Toujours dans la page : `aria-controls` doit désigner un élément existant. */}
      <div id="menu-entete" hidden={!ouvert} className="absolute inset-x-0 top-full z-50 border-b border-border bg-background px-6 py-3 shadow-lg">
        {ouvert && (
          <nav
            aria-label="Navigation principale"
            className="flex flex-col text-sm font-bold"
            // Liens seulement : fermer sur « Se déconnecter » retirerait le formulaire avant son envoi.
            onClick={(e) => (e.target as HTMLElement).closest('a') && fermer()}
          >
            {connecte && (
              <>
                <Link href="/historique" className={LIEN}>Mes recherches</Link>
                <Link href="/biens" className={LIEN}>Mes biens</Link>
              </>
            )}
            <Link href="/#comment-ca-marche" className={LIEN}>Comment ça marche</Link>
            {connecte ? (
              <div className="mt-2 flex flex-col gap-2 border-t border-border pt-3">
                {email && <span className="break-all text-ink-secondary">{email}</span>}
                <form action="/logout" method="POST">
                  <Button variant="secondary" type="submit" className="w-full">
                    Se déconnecter
                  </Button>
                </form>
              </div>
            ) : (
              pathname !== '/login' && ( // page courante côté navigateur : la mise en page serveur n'est pas recalculée
                <Button variant="secondary" href="/login" className="mt-2 w-full">
                  Connexion
                </Button>
              )
            )}
          </nav>
        )}
      </div>
    </div>
  );
}
