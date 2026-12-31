import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { searchQueryFromRow, candidateFromRow, type SearchQueryRow, type CandidateRow } from '@/lib/db';
import { ShortlistView } from '@/components/ShortlistView';
import { RelireStatuts } from '@/components/RelireStatuts';
import { WelcomeBanner } from '@/components/WelcomeBanner';
import { Chip } from '@/components/ui/Chip';
import { COPY, etageLabel } from '@/lib/copy';
import { formatDate, surfaceTarget } from '@/lib/scoring';
import { groupKey } from '@/lib/group';
import { hasMapPosition } from '@/lib/geo-france';
import { municipalityCenter } from '@/lib/ban';
import { dateFinBaseAdeme } from '@/lib/ademe';
import { communesOfCandidates, placeLabels } from '@/lib/places';
import { PRIVATE_PAGE_ROBOTS } from '@/lib/seo';
import { lireAffinagesRestants } from '@/lib/quota';
import { lireQuotaRecherches } from '@/lib/quota-email';
import { AFFINAGES_PAR_RECHERCHE } from '@/lib/limites';

// Titre générique, volontairement sans critère ni adresse : jamais indexé.
export const metadata: Metadata = {
  title: COPY.meta.results.title,
  description: COPY.meta.results.description,
  robots: PRIVATE_PAGE_ROBOTS,
};

// SSR : fetch direct Supabase (pas de polling/SSE, cf. POST /api/queries qui
// a déjà tout persisté avant de renvoyer queryId). Le rendu interactif
// (filtres, carte, liste, statut) est délégué à ShortlistView (client).
//
// Route protégée par middleware.ts (redirection /login déjà faite si pas de
// session) ; client Supabase lié à la session utilisateur (pas l'anon
// global lib/supabase.ts) pour que les policies RLS voient `auth.uid()`.
// L'isolation par utilisateur est assurée par ces policies RLS
// (supabase/migrations/<date>_rls_strict.sql) : la query d'un autre
// utilisateur est simplement absente du résultat, d'où le même notFound()
// que pour un id inexistant — ne révèle jamais qu'une ressource appartenant
// à quelqu'un d'autre existe.
export default async function ShortlistPage({
  params,
  searchParams,
}: {
  params: Promise<{ queryId: string }>;
  searchParams: Promise<{ total?: string; degraded?: string; truncated?: string; elargi?: string }>;
}) {
  const { queryId } = await params;
  const { total, degraded, truncated, elargi } = await searchParams;
  const supabase = await getSupabaseServerClient();

  const { data: queryRow, error: queryError } = await supabase
    .from('dpe_search_query')
    .select('*')
    .eq('id', queryId)
    .single();

  if (queryError || !queryRow) {
    notFound();
  }

  const { data: candidateRows, error: candidatesError } = await supabase
    .from('dpe_candidate')
    .select('*')
    .eq('query_id', queryId)
    .order('created_at', { ascending: true });

  if (candidatesError) {
    throw new Error(`Chargement des candidats impossible : ${candidatesError.message}`);
  }

  const query = searchQueryFromRow(queryRow as SearchQueryRow);
  // Quota restant (lecture seule) : recherches gratuites du mois et affinages de cette recherche. Illisible : rien d'affiché.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const [quota, affinagesRestants] = await Promise.all([user ? lireQuotaRecherches(user) : null, lireAffinagesRestants(queryId)]);
  const candidates = (candidateRows ?? []).map((r) => candidateFromRow(r as CandidateRow));

  // Un logement par carte : les DPE de même clé et mêmes coordonnées comptent pour un (cf. lib/group.ts).
  // Le titre et le sous-titre sont calculés côté client (ShortlistView) sur les adresses affichées.
  const distinctLogements = Array.from(new Map(candidates.map((c) => [groupKey(c), c])).values());

  // « 100 meilleures adresses sur N » : N transmis par la recherche qui vient d'aboutir (?total=),
  // affiché seulement s'il dépasse bien ce qui est enregistré. Purement informatif.
  const totalParam = Number(total);
  const totalAddresses = Number.isInteger(totalParam) && totalParam > distinctLogements.length ? totalParam : null;

  // Aucun candidat localisable (adresses non géocodées) : la carte part du centre de la commune plutôt que de la France entière.
  const communeCenter = candidates.some(hasMapPosition) ? null : await municipalityCenter(query.codesPostaux?.[0] ?? query.codePostal);

  // Aucun résultat : le message cite la date à laquelle la base s'arrête (mise en cache 24 h).
  const finBase = candidates.length === 0 ? await dateFinBaseAdeme() : null;

  const surface = surfaceTarget(query);
  const chips = (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      {query.consoEpMin != null && <Chip>{query.consoEpMin} kWh/m²/an</Chip>}
      {query.emissionGesMin != null && <Chip>{query.emissionGesMin} kg CO₂/m²/an</Chip>}
      {query.etageMin != null && <Chip>{etageLabel(query.etageMin)}</Chip>}
      {surface != null && <Chip>{String(Math.round(surface * 10) / 10).replace('.', ',')} m²</Chip>}
      {query.anneeConstruction != null && <Chip>Construit en {query.anneeConstruction}</Chip>}
      {query.dateDpe && <Chip>DPE du {formatDate(query.dateDpe)}</Chip>}
      {query.nbNiveaux != null && <Chip>Immeuble de {query.nbNiveaux} étage{query.nbNiveaux > 1 ? 's' : ''}</Chip>}
      {query.energieFinaleKwh != null && <Chip>{String(query.energieFinaleKwh).replace('.', ',')} kWh/an d'énergie finale</Chip>}
      {query.typeBien && <Chip>{COPY.typeBien.chip[query.typeBien]}</Chip>}
      {placeLabels(query).map((label) => (
        <Chip key={label}>{label}</Chip>
      ))}
      <Link
        href={`/recherche?queryId=${query.id}${elargi === '1' ? '&elargi=1' : ''}`}
        className="ml-1 inline-flex min-h-[44px] items-center text-sm font-bold text-primary hover:underline"
      >
        Modifier la recherche
      </Link>
    </div>
  );

  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      <WelcomeBanner />
      <RelireStatuts />
      <ShortlistView
        query={query}
        finBase={finBase ? formatDate(finBase) : null}
        elargie={elargi === '1'}
        candidates={candidates}
        chips={chips}
        totalAddresses={totalAddresses}
        degradedEnergie={(degraded ?? '').split(',').includes('energie')}
        degradedNiveaux={(degraded ?? '').split(',').includes('niveaux')}
        degradedPortee={(degraded ?? '').split(',').includes('portee')}
        communes={communesOfCandidates(candidates)}
        communeCenter={communeCenter}
        recherchesRestantes={quota?.restantes ?? null}
        affinagesRestantsInit={affinagesRestants}
        affinagesLimite={AFFINAGES_PAR_RECHERCHE}
        truncatedTotal={truncated && Number.isFinite(Number(truncated)) ? Number(truncated) : null}
      />
    </main>
  );
}
