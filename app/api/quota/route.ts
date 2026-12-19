import { NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { apiError, logServerError } from '@/lib/api-error';
import { lireQuotaRecherches } from '@/lib/quota';

/**
 * Recherches gratuites du mois pour le compte connecté : { recherches: { utilisees, limite, restantes, renouvellement } }.
 * Lecture seule. Aucune information sur les compteurs globaux (BDNB). Session requise (401 sinon) ; compteur illisible : 503.
 * Pas de contrôle d'origine : requête GET, sans effet.
 */
export async function GET() {
  let supabase;
  try {
    supabase = await getSupabaseServerClient();
  } catch (err) {
    logServerError('api/quota', err);
    return apiError('indisponible', 500);
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return apiError('authentification', 401);

  const recherches = await lireQuotaRecherches(user.id);
  if (!recherches) return apiError('indisponible', 503);
  return NextResponse.json({ recherches }, { headers: { 'Cache-Control': 'no-store' } });
}
