import { NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { searchQueryFromRow, type SearchQueryRow } from '@/lib/db';

/**
 * Utilisé par app/page.tsx pour pré-remplir le formulaire depuis
 * ?queryId=xxx ("Modifier la recherche", cf. components/ShortlistView.tsx
 * et app/shortlist/[queryId]/page.tsx). Soumettre crée une nouvelle query
 * (pas d'UPDATE) : l'historique garde trace des tentatives successives.
 *
 * Session requise (401 sinon). L'isolation par utilisateur est désormais
 * assurée par les policies RLS (supabase/migrations/<date>_rls_strict.sql) :
 * la query d'un autre utilisateur est simplement absente du résultat
 * (`select` filtré côté base), d'où le même 404 "Recherche introuvable" que
 * pour un id inexistant — ne révèle jamais qu'une ressource appartenant à
 * quelqu'un d'autre existe.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  let supabase;
  try {
    supabase = await getSupabaseServerClient();
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentification requise' }, { status: 401 });
  }

  const { data, error } = await supabase.from('dpe_search_query').select('*').eq('id', id).single();
  if (error || !data) {
    return NextResponse.json({ error: 'Recherche introuvable' }, { status: 404 });
  }

  return NextResponse.json(searchQueryFromRow(data as SearchQueryRow));
}
