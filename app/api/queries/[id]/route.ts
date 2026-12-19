import { NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { searchQueryFromRow, type SearchQueryRow } from '@/lib/db';
import { apiError, logServerError } from '@/lib/api-error';
import { lireAffinagesRestants } from '@/lib/quota';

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
    logServerError('api/queries/[id]', err);
    return apiError('indisponible', 500);
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return apiError('authentification', 401);
  }

  const { data, error } = await supabase.from('dpe_search_query').select('*').eq('id', id).single();
  if (error || !data) {
    return apiError('introuvable', 404, 'Recherche introuvable');
  }

  // Affinages restants sur cette recherche (null si le compteur est illisible : le serveur appliquera la limite de toute façon).
  const affinagesRestants = await lireAffinagesRestants(id);
  return NextResponse.json({ ...searchQueryFromRow(data as SearchQueryRow), affinagesRestants });
}
