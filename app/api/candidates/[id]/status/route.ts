import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { CORPS_MAX } from '@/lib/bornes';
import { lireCorpsJson } from '@/lib/corps-requete';
import { apiError, logServerError } from '@/lib/api-error';

const bodySchema = z
  .object({
    status: z.enum(['a_verifier', 'ecarte', 'confirme', 'visite']),
  })
  .strict();

/**
 * Matérialise le workflow multi-passes (à vérifier / écarté / à visiter /
 * confirmé) : mise à jour optimiste côté client (ShortlistView), ce PATCH
 * persiste le choix. Statut par défaut à l'insertion : 'a_verifier'.
 *
 * Session requise (401 sinon). L'isolation par utilisateur est assurée par
 * les policies RLS (supabase/migrations/<date>_rls_strict.sql, via la
 * recherche parente) : un `update` sur un candidat qui n'existe pas ou
 * n'appartient pas à l'utilisateur courant touche 0 ligne — indiscernable
 * l'un de l'autre, d'où le `.select('id')` pour le détecter et répondre 404
 * dans les deux cas, sans jamais révéler qu'une ressource appartenant à
 * quelqu'un d'autre existe.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const corps = await lireCorpsJson(request, CORPS_MAX.court);
  if (corps.tropGros) return apiError('corps_trop_gros', 413);
  const json = corps.json;
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return apiError('validation', 400, 'Statut invalide');
  }

  let supabase;
  try {
    supabase = await getSupabaseServerClient();
  } catch (err) {
    logServerError('api/candidates/status', err);
    return apiError('indisponible', 500);
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return apiError('authentification', 401);
  }

  const { data, error } = await supabase
    .from('dpe_candidate')
    .update({ status: parsed.data.status })
    .eq('id', id)
    .select('id');

  if (error) {
    logServerError('api/candidates/status mise à jour', error);
    return apiError('indisponible', 500);
  }
  if (!data || data.length === 0) {
    return apiError('introuvable', 404, 'Candidat introuvable');
  }

  return NextResponse.json({ ok: true });
}
