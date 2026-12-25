'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { SearchQuery } from '@/types/dpe';
import { COPY } from '@/lib/copy';
import { surfaceTarget } from '@/lib/scoring';
import { MAX_ADDRESSES } from '@/lib/group';
import { Button } from './ui/Button';

/** Mêmes critères que la recherche « maison » sans résultat, dans tous les types de bien. Jamais lancée sans clic. */
function corps(q: SearchQuery) {
  const surface = surfaceTarget(q);
  const tolerance =
    q.surfaceMin != null && q.surfaceMax != null ? Math.round((100 * (q.surfaceMax - q.surfaceMin)) / (q.surfaceMax + q.surfaceMin)) : undefined;
  return {
    typeElargi: true,
    consoEp: q.consoEpMin,
    emissionGes: q.emissionGesMin ?? undefined,
    codesPostaux: q.chercherToutMarseille ? (q.codesPostaux ?? []) : (q.codesPostaux ?? [q.codePostal]),
    chercherToutMarseille: q.chercherToutMarseille,
    surfaceApprox: surface == null ? undefined : Math.round(surface * 100) / 100,
    surfaceTolerancePct: tolerance,
    anneeConstruction: q.anneeConstruction ?? undefined,
    dateDpe: q.dateDpe ?? undefined,
    energieFinaleKwh: q.energieFinaleKwh ?? undefined,
    etiquetteDpe: q.etiquetteDpe,
    etiquetteGes: q.etiquetteGes ?? undefined,
    listingUrl: q.listingUrl ?? undefined,
    listingAgence: q.listingAgence ?? undefined,
    notes: q.notes ?? undefined,
  };
}

export function ElargirRecherche({ query }: { query: SearchQuery }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function elargir() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/queries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps(query)) });
      const body = await res.json();
      if (!res.ok) {
        if (body.code === 'quota_epuise') setError(COPY.quota.epuisees(Number(body.limite) || 5, body.renouvellement ?? null));
        else if (body.code === 'trop_rapide') setError(COPY.quota.rechercheTropRapide(Number(body.reessayerDans) || 60));
        else if (body.code === 'adresse_non_acceptee') setError(COPY.adresseNonAcceptee);
        else setError(body.error ?? COPY.reseau);
        setLoading(false);
        return;
      }
      const params = new URLSearchParams({ elargi: '1' });
      if (Number(body.totalAddresses) > MAX_ADDRESSES) params.set('total', String(Number(body.totalAddresses)));
      if (body.truncated && Number.isFinite(Number(body.truncated.total))) params.set('truncated', String(Number(body.truncated.total)));
      router.push(`/shortlist/${body.queryId}?${params.toString()}`);
    } catch {
      setError(COPY.reseau);
      setLoading(false);
    }
  }

  return (
    <div className="flex w-full flex-col items-center gap-2">
      <Button type="button" variant="highlight" data-testid="elargir-types" onClick={elargir} disabled={loading}>
        {loading ? COPY.empty.elargirEnCours : COPY.empty.elargir}
      </Button>
      {error && (
        <p role="alert" data-testid="elargir-erreur" className="text-sm font-bold text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
