import type { Metadata } from 'next';
import Link from 'next/link';
import { lireBiensGardes } from '@/lib/biens';
import { communeOfAddress } from '@/lib/communes';
import { COPY } from '@/lib/copy';
import { libellesRecherches } from '@/lib/libelle-recherche';
import { streetOnly, toTitleCase } from '@/lib/format-address';
import { PRIVATE_PAGE_ROBOTS } from '@/lib/seo';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { RelireStatuts } from '@/components/RelireStatuts';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { EmptyState } from '@/components/ui/EmptyState';

export const metadata: Metadata = {
  title: COPY.meta.biens.title,
  description: COPY.meta.biens.description,
  robots: PRIVATE_PAGE_ROBOTS,
};

// Lecture seule. Session exigée par le middleware (chemin non public) ; la RLS limite les lignes au propriétaire.
export default async function BiensPage() {
  const biens = await lireBiensGardes(await getSupabaseServerClient());

  return (
    <main className="mx-auto max-w-4xl px-6 py-12">
      <RelireStatuts />
      <h1 className="text-2xl font-extrabold text-ink">{COPY.biens.titre}</h1>
      {biens.length === 0 ? (
        <div className="mt-8">
          <EmptyState title={COPY.biens.videTitre} description={COPY.biens.videTexte}>
            <Button href="/historique">{COPY.quota.voirMesRecherches}</Button>
          </EmptyState>
        </div>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted-foreground">{COPY.biens.nombre(biens.length)}</p>
          <ul className="mt-8 space-y-3">
            {biens.map((bien) => {
              const commune = communeOfAddress(bien.codePostal, bien.identifiantBan);
              const adresse = toTitleCase(streetOnly(bien.adresse));
              const libelles = libellesRecherches(bien.recherches);
              return (
                <li key={bien.cle} data-testid="bien" className="rounded-card border border-border bg-card p-5">
                  <p className="break-words font-extrabold text-ink">{adresse}</p>
                  <p className="mt-1 text-sm text-ink-secondary">
                    {bien.codePostal}
                    {commune ? ` ${commune}` : ''}
                  </p>
                  {bien.type && (
                    <div className="mt-2">
                      <Chip variant="outline">{bien.type === 'immeuble' ? COPY.biens.immeuble : COPY.typeBien.chip[bien.type]}</Chip>
                    </div>
                  )}
                  <ul className="mt-2">
                    {bien.recherches.map((r) => (
                      <li key={r.id}>
                        {/* Nom lu : le texte visible, puis l'adresse, pour distinguer les liens d'un bien à l'autre. */}
                        <Link
                          href={`/shortlist/${r.id}`}
                          aria-label={`${COPY.biens.recherche(libelles.get(r.id)!)}, ${adresse}, ${bien.codePostal}`}
                          className="inline-flex min-h-[44px] items-center py-1 text-sm font-bold text-primary underline"
                        >
                          {COPY.biens.recherche(libelles.get(r.id)!)}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </main>
  );
}
