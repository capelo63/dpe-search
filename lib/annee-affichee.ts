import type { Candidate } from '@/types/dpe';

/**
 * Année (ou période) de construction à montrer pour une adresse : l'année de la BDNB (bâtiment), sinon l'année exacte du
 * DPE, sinon la période du DPE. Partagée par la carte de la liste et la bulle de la carte (qui doivent dire la même chose).
 */
export function anneeAffichee(
  c: Pick<Candidate, 'bdnbAnneeConstruction' | 'anneeConstructionAdeme' | 'periodeConstruction'>
): { kind: 'annee' | 'periode'; value: string } | null {
  const annee = c.bdnbAnneeConstruction ?? c.anneeConstructionAdeme;
  if (annee != null) return { kind: 'annee', value: String(annee) };
  if (c.periodeConstruction) return { kind: 'periode', value: c.periodeConstruction };
  return null;
}
