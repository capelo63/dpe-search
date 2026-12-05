import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { searchQueryFromRow, candidateFromRow, type SearchQueryRow, type CandidateRow } from '@/lib/db';
import { ShortlistView } from '@/components/ShortlistView';
import { Chip } from '@/components/ui/Chip';
import { resultsHeading } from '@/lib/copy';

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
export default async function ShortlistPage({ params }: { params: Promise<{ queryId: string }> }) {
  const { queryId } = await params;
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

  // Titre calculé à partir des candidats : un seul arrondissement -> « ce
  // quartier » + son nom ; plusieurs (ou « Tout Marseille ») -> « le quartier »
  // sans nom (cf. lib/copy.ts). Seul le code postal par candidat est connu.
  const heading = resultsHeading(
    candidates.map((c) => c.codePostal),
    query.chercherToutMarseille
  );
  const count = `${candidates.length} adresse${candidates.length !== 1 ? 's' : ''} possible${
    candidates.length !== 1 ? 's' : ''
  }`;

  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      {candidates.length > 0 && (
        <>
          <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">{heading.title}</h1>
          <p data-testid="results-subtitle" className="mt-1 text-base text-ink-secondary">
            {heading.district ? `${heading.district} · ${count}` : count}
          </p>
        </>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {query.consoEpMin != null && <Chip>{query.consoEpMin} kWh/m²/an</Chip>}
        {query.emissionGesMin != null && <Chip>{query.emissionGesMin} kg CO₂/m²/an</Chip>}
        {query.etageMin != null && <Chip>Étage {query.etageMin}</Chip>}
        {query.chercherToutMarseille ? (
          <Chip>Tout Marseille</Chip>
        ) : (
          (query.codesPostaux ?? [query.codePostal]).map((cp) => <Chip key={cp}>{cp}</Chip>)
        )}
        <Link
          href={`/recherche?queryId=${query.id}`}
          className="ml-1 text-sm font-bold text-primary hover:underline"
        >
          Modifier la recherche
        </Link>
      </div>

      <ShortlistView query={query} candidates={candidates} />
    </main>
  );
}
