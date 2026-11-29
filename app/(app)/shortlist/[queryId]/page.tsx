import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getSupabaseServerClient, warnIfNotOwner } from '@/lib/supabase-server';
import { searchQueryFromRow, candidateFromRow, type SearchQueryRow, type CandidateRow } from '@/lib/db';
import { ShortlistView } from '@/components/ShortlistView';
import { RecordRecentQuery } from '@/components/RecordRecentQuery';
import { Chip } from '@/components/ui/Chip';

// SSR : fetch direct Supabase (pas de polling/SSE, cf. POST /api/queries qui
// a déjà tout persisté avant de renvoyer queryId). Le rendu interactif
// (filtres, carte, liste, statut) est délégué à ShortlistView (client).
//
// Checkpoint auth V1 : route protégée par middleware.ts (redirection /login
// déjà faite si pas de session) ; client Supabase lié à la session
// utilisateur (pas l'anon global lib/supabase.ts) pour rester compatible
// avec les RLS user-aware du checkpoint suivant. Pas encore de filtrage par
// user_id ici (cf. non-objectifs) — juste un log si la query consultée
// n'appartient pas à l'utilisateur courant.
export default async function ShortlistPage({ params }: { params: Promise<{ queryId: string }> }) {
  const { queryId } = await params;
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: queryRow, error: queryError } = await supabase
    .from('dpe_search_query')
    .select('*')
    .eq('id', queryId)
    .single();

  if (queryError || !queryRow) {
    notFound();
  }

  if (user) {
    warnIfNotOwner(user.id, (queryRow as SearchQueryRow).user_id, `GET /shortlist/${queryId}`);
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

  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      <RecordRecentQuery queryId={query.id} />

      {candidates.length > 0 && (
        <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">
          {candidates.length} adresse{candidates.length !== 1 ? 's' : ''} possible
          {candidates.length !== 1 ? 's' : ''}
        </h1>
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
