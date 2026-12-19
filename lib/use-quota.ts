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

export type CoutRecherche = { recherches: QuotaRecherches; cout: 0 | 1; modificationsGratuitesRestantes: number };

/** Paramètres de GET /api/quota pour les critères courants ; `null` si les critères ne sont pas (encore) exploitables. */
export function critereCout(a: { conso: string; ges: string; typeBien: string; codesPostaux: string[]; chercherToutMarseille: boolean }): string | null {
  const num = (v: string): number | null => {
    if (v.trim() === '') return null;
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) && n >= 0 && n < 100000 ? n : NaN;
  };
  const conso = num(a.conso);
  const ges = num(a.ges);
  if (conso === null || Number.isNaN(conso) || Number.isNaN(ges)) return null;
  if (a.codesPostaux.length === 0 && !a.chercherToutMarseille) return null;
  const p = new URLSearchParams();
  if (a.typeBien === 'maison' || a.typeBien === 'appartement') p.set('type', a.typeBien);
  p.set('conso', String(conso));
  if (ges !== null) p.set('ges', String(ges));
  if (a.codesPostaux.length > 0) p.set('communes', a.codesPostaux.join(','));
  if (a.chercherToutMarseille) p.set('toutMarseille', '1');
  return p.toString();
}

/**
 * Coût d'une relance avec les critères courants (0 : modification gratuite, 1 : nouvelle recherche décomptée), avec un délai
 * anti-rebond. `null` tant que la réponse n'est pas là, si les critères sont inexploitables ou si elle échoue : l'interface
 * retombe alors sur les messages habituels (le serveur reste seul juge).
 */
export function useCoutRecherche(critere: string | null, delaiMs = 400): CoutRecherche | null {
  const [etat, setEtat] = useState<{ critere: string; valeur: CoutRecherche } | null>(null);
  useEffect(() => {
    if (!critere) return;
    let alive = true;
    const t = setTimeout(() => {
      fetch(`/api/quota?${critere}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((b) => {
          if (alive && b?.recherches && (b.cout === 0 || b.cout === 1)) setEtat({ critere, valeur: b as CoutRecherche });
        })
        .catch(() => {});
    }, delaiMs);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [critere, delaiMs]);
  return critere && etat?.critere === critere ? etat.valeur : null;
}
