'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { CandidateStatus, SearchQuery } from '@/types/dpe';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { EmptyState } from '@/components/ui/EmptyState';
import { BRAND_DOMAIN } from '@/lib/brand';
import { COPY } from '@/lib/copy';
import { messageAffichable } from '@/lib/erreurs-saisie';
import { libellesRecherches } from '@/lib/libelle-recherche';
import { useQuota } from '@/lib/use-quota';
import { attendreEnregistrements } from '@/lib/statuts-en-cours';

type HistoryEntry = {
  query: SearchQuery;
  candidateCount: number;
  statusCounts: Partial<Record<CandidateStatus, number>>;
  /** Libellé du lieu calculé par le serveur (table des communes). */
  place?: string;
};

type LoadState = 'loading' | 'empty' | 'loaded' | 'error';

const PAGE_SIZE = 20;

const STATUS_ORDER: CandidateStatus[] = ['a_verifier', 'visite', 'confirme', 'ecarte'];

export default function HistoriquePage() {
  const [state, setState] = useState<LoadState>('loading');
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Toujours depuis la base (GET /api/queries/history, filtré par les
  // policies RLS) : jamais depuis un id mémorisé côté navigateur — un
  // utilisateur connecté doit voir TOUTES ses recherches, depuis n'importe
  // quel appareil, pas seulement celles lancées depuis ce navigateur-ci.
  async function fetchPage(offset: number, replace: boolean) {
    if (replace) {
      setState('loading');
    } else {
      setLoadingMore(true);
    }
    try {
      await attendreEnregistrements(); // un « Gardée » encore en route doit être compté
      const res = await fetch(`/api/queries/history?offset=${offset}&limit=${PAGE_SIZE}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `Erreur ${res.status}`);
      const { entries: pageEntries, total: pageTotal, hasMore: pageHasMore } = body as {
        entries: HistoryEntry[];
        total: number;
        hasMore: boolean;
      };
      setTotal(pageTotal);
      setHasMore(pageHasMore);
      setEntries((prev) => (replace ? pageEntries : [...prev, ...pageEntries]));
      setState(pageTotal === 0 ? 'empty' : 'loaded');
    } catch (err) {
      setErrorMessage(messageAffichable(err));
      setState('error');
    } finally {
      if (!replace) setLoadingMore(false);
    }
  }

  useEffect(() => {
    fetchPage(0, true);
  }, []);

  function handleLoadMore() {
    fetchPage(entries.length, false);
  }

  // Recalculés à chaque page chargée : deux recherches identiques se distinguent même à cheval sur deux pages.
  const libelles = libellesRecherches(
    entries.map((e) => e.query),
    (q) => `${entries.find((e) => e.query.id === q.id)?.place ?? q.codePostal}|${q.typeBien ?? ''}`
  );

  const quota = useQuota();
  const epuise = !!quota && quota.restantes === 0;
  /** « Nouvelle recherche » : grisé, avec l'explication à côté, quand le quota du mois est épuisé (l'historique reste utilisable). */
  const nouvelleRecherche = epuise && quota ? (
    <div className="flex flex-col items-end gap-2 sm:flex-row sm:items-center">
      <p data-testid="historique-quota-epuise" role="status" className="max-w-xs text-right text-sm text-muted-foreground">
        {COPY.quota.epuisees(quota.limite, quota.renouvellement)}
      </p>
      <Button type="button" disabled aria-disabled="true" className="whitespace-nowrap">
        Nouvelle recherche
      </Button>
    </div>
  ) : (
    <Button href="/recherche" className="whitespace-nowrap">Nouvelle recherche</Button>
  );

  function handleExport() {
    const blob = new Blob([JSON.stringify(entries, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${BRAND_DOMAIN.split('.')[0]}-historique-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <main className="mx-auto max-w-4xl px-6 py-12">
      {/* Étroit (360 px) : le bouton passe sous le titre plutôt que de couper l'un et l'autre en deux lignes. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="whitespace-nowrap text-2xl font-extrabold text-ink">Mes recherches</h1>
          {state === 'loaded' && (
            <p className="mt-1 text-sm text-muted-foreground">
              {total} recherche{total !== 1 ? 's' : ''}
            </p>
          )}
        </div>
        {state !== 'empty' && nouvelleRecherche}
      </div>

      <div className="mt-8">
        {state === 'loading' && (
          <p className="text-sm text-muted-foreground">Chargement de l&apos;historique…</p>
        )}

        {state === 'error' && (
          <p className="text-sm text-destructive">{errorMessage ?? 'Erreur inconnue.'}</p>
        )}

        {state === 'empty' && (
          <EmptyState
            title="Aucune recherche pour l'instant"
            description="Lance ta première recherche pour la retrouver ici."
          >
            {nouvelleRecherche}
          </EmptyState>
        )}

        {state === 'loaded' && (
          <>
            <ul className="space-y-3">
              {entries.map((entry) => (
                <HistoryRow key={entry.query.id} entry={entry} libelle={libelles.get(entry.query.id)!} />
              ))}
            </ul>

            {hasMore && (
              <div className="mt-6 flex justify-center">
                <Button variant="secondary" type="button" onClick={handleLoadMore} disabled={loadingMore}>
                  {loadingMore ? 'Chargement…' : 'Voir plus'}
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      {state === 'loaded' && (
        <div className="mt-10 flex gap-4 text-sm font-bold text-muted-foreground">
          <button type="button" onClick={handleExport} className="hover:underline">
            Exporter en JSON
          </button>
        </div>
      )}
    </main>
  );
}

function HistoryRow({ entry, libelle }: { entry: HistoryEntry; libelle: string }) {
  const { query, candidateCount, statusCounts } = entry;
  const cpLabel =
    entry.place ||
    (query.chercherToutMarseille ? 'Tout Marseille' : (query.codesPostaux ?? [query.codePostal]).join(', '));
  const etiquettes = query.etiquetteGes ? `${query.etiquetteDpe}/${query.etiquetteGes}` : query.etiquetteDpe;
  const signature =
    query.emissionGesMin != null
      ? `${etiquettes} · ${query.consoEpMin ?? '–'} · ${query.emissionGesMin}`
      : `${etiquettes} · ${query.consoEpMin ?? '–'}`;
  const statusParts = STATUS_ORDER.filter((s) => (statusCounts[s] ?? 0) > 0).map(
    (s) => COPY.historique.statut[s](statusCounts[s] ?? 0)
  );
  const listingRef = query.listingAgence || query.listingUrl;

  return (
    <li>
      <Link
        href={`/shortlist/${query.id}`}
        className="block rounded-card border border-border bg-card p-5 transition-colors hover:border-primary"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <span className="font-extrabold text-ink">{cpLabel}</span>
          <span data-testid="historique-date" className="text-xs text-muted-foreground">
            {libelle}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {query.typeBien && <Chip variant="outline">{COPY.typeBien.chip[query.typeBien]}</Chip>}
          <Chip variant="outline">{signature}</Chip>
        </div>
        <div className="mt-2 text-sm text-ink-secondary">
          {COPY.historique.adresses(candidateCount)}
          {statusParts.length > 0 && (
            <span className="text-muted-foreground"> · {statusParts.join(' · ')}</span>
          )}
        </div>
        {listingRef && <div className="mt-1 truncate text-xs text-muted-foreground">{listingRef}</div>}
      </Link>
    </li>
  );
}
