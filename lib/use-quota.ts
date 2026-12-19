'use client';

import { useEffect, useState } from 'react';

export type QuotaRecherches = { utilisees: number; limite: number; restantes: number; renouvellement: string | null };

/** Recherches gratuites du mois (GET /api/quota). `null` tant que la réponse n'est pas là, ou si elle échoue (rien n'est alors affiché). */
export function useQuota(): QuotaRecherches | null {
  const [quota, setQuota] = useState<QuotaRecherches | null>(null);
  useEffect(() => {
    let alive = true;
    fetch('/api/quota')
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (alive && b?.recherches && typeof b.recherches.restantes === 'number') setQuota(b.recherches as QuotaRecherches);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return quota;
}
