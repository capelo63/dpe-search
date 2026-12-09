import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { searchQueryFromRow, candidateFromRow, type SearchQueryRow, type CandidateRow } from '@/lib/db';
import { ShortlistView } from '@/components/ShortlistView';
import { WelcomeBanner } from '@/components/WelcomeBanner';
import { Chip } from '@/components/ui/Chip';
import { COPY, etageLabel, resultsDistrict, resultsSubtitle } from '@/lib/copy';
import { formatDate, surfaceTarget } from '@/lib/scoring';
import { groupKey } from '@/lib/group';
import { PRIVATE_PAGE_ROBOTS } from '@/lib/seo';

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
  searchParams: Promise<{ total?: string }>;
}) {
  const { queryId } = await params;
  const { total } = await searchParams;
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
  const candidates = (candidateRows ?? []).map((r) => candidateFromRow(r as CandidateRow));

  // Titre unique ; sous-titre selon les arrondissements des candidats (cf.
  // lib/copy.ts). Seul le code postal par candidat est connu, pas de quartier fin.
  // Un logement par carte : les DPE de même clé et mêmes coordonnées comptent pour un (cf. lib/group.ts).
  const distinctLogements = Array.from(new Map(candidates.map((c) => [groupKey(c), c])).values());
  const subtitle = resultsSubtitle(
    distinctLogements.map((c) => c.codePostal),
    query.chercherToutMarseille
  );

  // « 100 meilleures adresses sur N » : N transmis par la recherche qui vient d'aboutir (?total=),
  // affiché seulement s'il dépasse bien ce qui est enregistré. Purement informatif.
  const totalParam = Number(total);
  const totalAddresses = Number.isInteger(totalParam) && totalParam > distinctLogements.length ? totalParam : null;

  const surface = surfaceTarget(query);
  const chips = (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      {query.consoEpMin != null && <Chip>{query.consoEpMin} kWh/m²/an</Chip>}
      {query.emissionGesMin != null && <Chip>{query.emissionGesMin} kg CO₂/m²/an</Chip>}
      {query.etageMin != null && <Chip>{etageLabel(query.etageMin)}</Chip>}
      {surface != null && <Chip>{String(Math.round(surface * 10) / 10).replace('.', ',')} m²</Chip>}
      {query.anneeConstruction != null && <Chip>Construit en {query.anneeConstruction}</Chip>}
      {query.dateDpe && <Chip>DPE du {formatDate(query.dateDpe)}</Chip>}
      {query.chercherToutMarseille ? (
        <Chip>Tout Marseille</Chip>
      ) : (
        (query.codesPostaux ?? [query.codePostal]).map((cp) => <Chip key={cp}>{cp}</Chip>)
      )}
      <Link
        href={`/recherche?queryId=${query.id}`}
        className="ml-1 inline-flex min-h-[44px] items-center text-sm font-bold text-primary hover:underline"
      >
        Modifier la recherche
      </Link>
    </div>
  );

  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      <WelcomeBanner />
      <ShortlistView
        query={query}
        candidates={candidates}
        defaultSubtitle={subtitle}
        districtSubtitle={resultsDistrict(
          distinctLogements.map((c) => c.codePostal),
          query.chercherToutMarseille
        )}
        chips={chips}
        totalAddresses={totalAddresses}
      />
    </main>
  );
}
