import { Chip } from '@/components/ui/Chip';
import { COPY, etageLabel } from '@/lib/copy';
import { formatDate, surfaceTarget } from '@/lib/scoring';
import type { SearchQuery } from '@/types/dpe';

/** Pastilles de rappel des critères (page d'une recherche et vue visiteur). Les lieux sont calculés côté serveur (lib/places.ts). */
export function ChipsCriteres({ query, lieux }: { query: SearchQuery; lieux: string[] }) {
  const surface = surfaceTarget(query);
  return (
    <>
      {query.consoEpMin != null && <Chip>{query.consoEpMin} kWh/m²/an</Chip>}
      {query.emissionGesMin != null && <Chip>{query.emissionGesMin} kg CO₂/m²/an</Chip>}
      {query.etageMin != null && <Chip>{etageLabel(query.etageMin)}</Chip>}
      {surface != null && <Chip>{String(Math.round(surface * 10) / 10).replace('.', ',')} m²</Chip>}
      {query.anneeConstruction != null && <Chip>Construit en {query.anneeConstruction}</Chip>}
      {query.dateDpe && <Chip>DPE du {formatDate(query.dateDpe)}</Chip>}
      {query.nbNiveaux != null && <Chip>Immeuble de {query.nbNiveaux} étage{query.nbNiveaux > 1 ? 's' : ''}</Chip>}
      {query.energieFinaleKwh != null && <Chip>{String(query.energieFinaleKwh).replace('.', ',')} kWh/an d&apos;énergie finale</Chip>}
      {query.typeBien && <Chip>{COPY.typeBien.chip[query.typeBien]}</Chip>}
      {lieux.map((label) => (
        <Chip key={label}>{label}</Chip>
      ))}
    </>
  );
}
