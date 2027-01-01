'use client';

import type { Candidate, SearchQuery } from '@/types/dpe';
import { COPY } from '@/lib/copy';
import { ShortlistView } from '@/components/ShortlistView';
import { ChipsCriteres } from '@/components/ChipsCriteres';
import { Button } from '@/components/ui/Button';

/** Réponse de POST /api/visiteur/recherche. Gardée en mémoire seulement : ni base, ni stockage du navigateur. */
export type ResultatVisiteur = {
  query: SearchQuery;
  candidates: Candidate[];
  totalAddresses: number | null;
  lieux: string[];
  communes: Record<string, string>;
  communeCenter: [number, number] | null;
  finBase: string | null;
  truncated?: { total: number; read: number };
  elargie?: boolean;
};

export function ResultatsVisiteur({ resultat, onCreerCompte, onModifier, limite = false }: { resultat: ResultatVisiteur; onCreerCompte: () => void; onModifier: () => void; /** Plus de recherche sans compte aujourd'hui. */ limite?: boolean }) {
  const { query, candidates, totalAddresses, lieux, truncated } = resultat;
  return (
    <>
      <div data-testid="visiteur-bandeau" className="mb-6 rounded-card border-2 border-primary bg-card p-5">
        <p className="text-sm font-bold text-ink">{COPY.visiteur.bandeau}</p>
        <p className="mt-1 text-sm text-muted-foreground">{COPY.visiteur.bandeauAide}</p>
        {limite && (
          <p data-testid="visiteur-apres" className="mt-2 text-sm font-bold text-ink">
            {COPY.visiteur.apresRecherche}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="button" onClick={onCreerCompte}>
            {COPY.visiteur.creerCompte}
          </Button>
          <button type="button" onClick={onModifier} className="inline-flex min-h-[44px] items-center text-sm font-bold text-primary hover:underline">
            Modifier la recherche
          </button>
        </div>
      </div>
      <ShortlistView
        query={query}
        candidates={candidates}
        chips={
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <ChipsCriteres query={query} lieux={lieux} />
          </div>
        }
        // « N meilleures adresses sur M » : seulement si des adresses ont été laissées de côté.
        totalAddresses={totalAddresses != null && totalAddresses > resultat.candidates.length ? totalAddresses : null}
        truncatedTotal={truncated?.total ?? null}
        communes={resultat.communes}
        communeCenter={resultat.communeCenter}
        finBase={resultat.finBase}
        elargie={resultat.elargie}
        visiteur={{ onModifier }}
      />
    </>
  );
}
