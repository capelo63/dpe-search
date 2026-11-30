import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseServerClient } from '@/lib/supabase-server';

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

  const json = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Statut invalide' }, { status: 400 });
  }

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

  const { data, error } = await supabase
    .from('dpe_candidate')
    .update({ status: parsed.data.status })
    .eq('id', id)
    .select('id');

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data || data.length === 0) {
    return NextResponse.json({ error: 'Candidat introuvable' }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
