'use client';

import { useCallback, useMemo, useState } from 'react';
import type { Candidate, CandidateStatus, SearchQuery } from '@/types/dpe';
import { scoreCandidate, type ScoredCandidate } from '@/lib/scoring';
import { FiltresDynamiques, type Filters, type FilterBounds } from './FiltresDynamiques';
import { CarteCandidats } from './CarteCandidats';
import { ResultCard } from './ui/ResultCard';
import { EmptyState } from './ui/EmptyState';
import { Button } from './ui/Button';

export function ShortlistView({
  query,
  candidates: initialCandidates,
}: {
  query: SearchQuery;
  candidates: Candidate[];
}) {
  const [candidates, setCandidates] = useState(initialCandidates);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'map'>('list');
  const [showDiscarded, setShowDiscarded] = useState(false);

  const scored = useMemo<ScoredCandidate[]>(
    () => candidates.map((c) => ({ ...c, ...scoreCandidate(query, c) })),
    [candidates, query]
  );

  const bounds = useMemo<FilterBounds>(() => {
    const niveaux = scored.map((c) => c.bdnbNbNiveau).filter((v): v is number => v != null);
    const annees = scored.map((c) => c.bdnbAnneeConstruction).filter((v): v is number => v != null);
    const lots = scored.map((c) => c.bdnbNbLots).filter((v): v is number => v != null);
    // Bornes suggérées par le brief (1-6 / 1850-2020 / 1-50), étendues si un
    // candidat réel les dépasse — sinon un candidat pourrait être masqué dès
    // l'état initial du filtre par un plafond de slider trop bas.
    return {
      nbNiveau: { min: 1, max: Math.max(6, ...niveaux) },
      annee: { min: 1850, max: Math.max(2020, ...annees) },
      nbLots: { min: 1, max: Math.max(50, ...lots) },
    };
  }, [scored]);

  const surfaceReference =
    query.surfaceMin != null && query.surfaceMax != null ? (query.surfaceMin + query.surfaceMax) / 2 : null;

  const [filters, setFilters] = useState<Filters>(() => ({
    nbNiveauMax: bounds.nbNiveau.max,
    anneeConstructionMax: bounds.annee.max,
    nbLotsMin: bounds.nbLots.min,
    nbLotsMax: bounds.nbLots.max,
    surfaceTolerancePct: 30,
  }));

  const filtered = useMemo(
    () =>
      scored.filter((c) => {
        if (c.bdnbNbNiveau != null && c.bdnbNbNiveau > filters.nbNiveauMax) return false;
        if (c.bdnbAnneeConstruction != null && c.bdnbAnneeConstruction >= filters.anneeConstructionMax) return false;
        if (
          c.bdnbNbLots != null &&
          (c.bdnbNbLots < filters.nbLotsMin || c.bdnbNbLots > filters.nbLotsMax)
        )
          return false;
        if (surfaceReference != null && c.surfaceHabitable != null) {
          const lo = surfaceReference * (1 - filters.surfaceTolerancePct / 100);
          const hi = surfaceReference * (1 + filters.surfaceTolerancePct / 100);
          if (c.surfaceHabitable < lo || c.surfaceHabitable > hi) return false;
        }
        return true;
      }),
    [scored, filters, surfaceReference]
  );

  // Classement par probabilité décroissante (score/total) : le rang affiché
  // (cartes + pins numérotés) suit cet ordre, pas l'ordre de retour Supabase.
  // Les candidats écartés sont masqués par défaut (pas un résultat à part
  // entière) mais restent accessibles via "Voir les écartés" — un candidat
  // écarté par erreur doit pouvoir être retrouvé, pas disparaître pour de bon.
  const discardedCount = filtered.filter((c) => c.status === 'ecarte').length;
  const displayed = useMemo(
    () => (showDiscarded ? filtered : filtered.filter((c) => c.status !== 'ecarte')),
    [filtered, showDiscarded]
  );
  const ranked = useMemo(
    () => [...displayed].sort((a, b) => b.score / b.total - a.score / a.total),
    [displayed]
  );

  const handleLocate = useCallback((id: string) => {
    setSelectedId(id);
    setMobileView('map');
  }, []);

  async function patchStatus(id: string, nextStatus: CandidateStatus) {
    const previous = candidates;
    setCandidates((cs) => cs.map((c) => (c.id === id ? { ...c, status: nextStatus } : c)));
    try {
      const res = await fetch(`/api/candidates/${id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) throw new Error(await res.text());
    } catch {
      setCandidates(previous); // rollback si le PATCH échoue
    }
  }

  function handleToggleKept(id: string, currentlyKept: boolean) {
    patchStatus(id, currentlyKept ? 'a_verifier' : 'confirme');
  }

  function handleToggleDiscarded(id: string, currentlyDiscarded: boolean) {
    patchStatus(id, currentlyDiscarded ? 'a_verifier' : 'ecarte');
  }

  if (candidates.length === 0) {
    return (
      <div className="mt-8">
        <EmptyState
          icon={<SearchIllustration />}
          title={<>Aucune adresse pour l&apos;instant</>}
          description="Le diagnostic n'est peut-être pas encore publié, ou une valeur est légèrement différente de celle de l'annonce."
        >
          <Essaie query={query} />
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-6">
      <FiltresDynamiques
        bounds={bounds}
        filters={filters}
        onChange={setFilters}
        surfaceReferenceDisponible={surfaceReference != null}
      />

      {discardedCount > 0 && (
        <button
          type="button"
          onClick={() => setShowDiscarded((v) => !v)}
          className="text-sm font-bold text-primary hover:underline"
        >
          {showDiscarded
            ? 'Masquer les candidats écartés'
            : `Voir les candidats écartés (${discardedCount})`}
        </button>
      )}

      {ranked.length === 0 ? (
        <EmptyState
          title="Aucun candidat ne passe ces filtres"
          description="Essaie d'élargir les filtres ci-dessus, ou modifie la recherche."
        >
          <Button href={`/recherche?queryId=${query.id}`}>Modifier la recherche</Button>
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_500px]">
          <div className={mobileView === 'map' ? 'hidden lg:block' : undefined}>
            <div className="space-y-4">
              {ranked.map((c, index) => (
                <ResultCard
                  key={c.id}
                  candidate={c}
                  rank={index + 1}
                  isTop={index === 0}
                  kept={c.status === 'confirme'}
                  discarded={c.status === 'ecarte'}
                  onLocate={() => handleLocate(c.id)}
                  onToggleKept={() => handleToggleKept(c.id, c.status === 'confirme')}
                  onToggleDiscarded={() => handleToggleDiscarded(c.id, c.status === 'ecarte')}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => setMobileView('map')}
              className="mt-4 block w-full rounded-full border-2 border-ink py-3 text-center text-sm font-bold text-ink lg:hidden"
            >
              Voir la carte
            </button>
          </div>

          <div className={mobileView === 'list' ? 'hidden lg:block' : 'lg:sticky lg:top-6'}>
            <CarteCandidats candidates={ranked} selectedId={selectedId} onMarkerClick={setSelectedId} />
            <button
              type="button"
              onClick={() => setMobileView('list')}
              className="mt-4 block w-full rounded-full border-2 border-ink py-3 text-center text-sm font-bold text-ink lg:hidden"
            >
              Voir la liste
            </button>
          </div>
        </div>
      )}

      <p className="text-center text-xs text-muted-foreground">
        Résultats classés par probabilité, d&apos;après les diagnostics publics.
      </p>
    </div>
  );
}

function Essaie({ query }: { query: SearchQuery }) {
  return (
    <div className="w-full text-center">
      <p className="mb-3 text-sm font-bold text-ink">Essaie plutôt :</p>
      <ul className="mx-auto inline-block list-disc space-y-1 pl-5 text-left text-sm text-muted-foreground">
        {!query.chercherToutMarseille && <li>Élargir à tout Marseille</li>}
        {query.etageMin != null && <li>Retirer l&apos;étage, si tu n&apos;es pas sûr</li>}
        <li>Vérifier la consommation et les émissions dans l&apos;annonce</li>
      </ul>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
        <Button href={`/recherche?queryId=${query.id}`}>Modifier la recherche</Button>
        <Button variant="secondary" href="/">
          Nouvelle annonce
        </Button>
      </div>
    </div>
  );
}

function SearchIllustration() {
  return (
    <svg width="72" height="72" viewBox="0 0 72 72" fill="none" aria-hidden="true">
      <circle cx="31" cy="31" r="18" stroke="#14213D" strokeWidth="3" fill="none" />
      <line x1="44" y1="44" x2="60" y2="60" stroke="#14213D" strokeWidth="3" strokeLinecap="round" />
      <circle cx="31" cy="31" r="18" fill="#FFE066" fillOpacity="0.4" />
      <text x="31" y="38" textAnchor="middle" fontSize="20" fontWeight="800" fill="#14213D">
        ?
      </text>
    </svg>
  );
}
