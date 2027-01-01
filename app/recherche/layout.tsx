import type { Metadata } from 'next';
import { COPY } from '@/lib/copy';
import { PRIVATE_PAGE_ROBOTS } from '@/lib/seo';
import { SiteFooter } from '@/components/SiteFooter';
import { VisiteurProvider } from '@/components/visiteur/contexte';
import { refusVisiteurDuJour, visiteurPeutChercher } from '@/lib/visiteur-actif';

// Rendu dynamique forcé (sinon prerendu statiquement au build, puisque
// app/recherche/page.tsx est un Client Component sans dépendance serveur) :
// la CSP par nonce (lib/supabase-middleware.ts) a besoin d'un rendu par
// requête pour que les scripts injectés par Next.js portent le bon nonce —
// sans ça, cette page reste statique et porte un nonce figé au build qui ne
// correspond jamais au nonce de la requête réelle, et tout le JS de la page
// (donc toute son interactivité) se retrouve bloqué par le navigateur.
// `export const dynamic` n'a d'effet que dans un Server Component : d'où ce
// layout dédié (page.tsx est 'use client', ignoré pour ce réglage).
// Repéré en testant la CSP sur chaque route (seule page d'UI, hors API,
// statiquement prerendue).
export const dynamic = 'force-dynamic';

// Parcours de saisie : jamais indexé (lib/seo.ts), titre et description sans donnée personnelle.
export const metadata: Metadata = {
  title: COPY.meta.recherche.title,
  description: COPY.meta.recherche.description,
  robots: PRIVATE_PAGE_ROBOTS,
};

// Pied de page (liens légaux + sources) sous le parcours : le parcours garde son propre en-tête (pas de header global).
export default async function RechercheLayout({ children }: { children: React.ReactNode }) {
  const actif = await visiteurPeutChercher();
  const refus = actif ? await refusVisiteurDuJour() : null;
  return (
    <>
      <VisiteurProvider actif={actif} refus={refus}>{children}</VisiteurProvider>
      <SiteFooter />
    </>
  );
}
