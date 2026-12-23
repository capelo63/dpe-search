import { NextResponse } from 'next/server';
import { CORPS_MAX } from '@/lib/bornes';
import { lireCorpsJson } from '@/lib/corps-requete';
import { apiError } from '@/lib/api-error';
import { estDomaineJetable } from '@/lib/domaines-jetables';

/**
 * Contrôle préalable de la page de connexion, avant l'envoi du lien : refuse les adresses jetables avec un message clair.
 * Confort seulement (contournable en appelant Supabase directement) : le contrôle qui fait foi est celui du lancement
 * d'une recherche (POST /api/queries). Public, sans effet : rien n'est enregistré ni journalisé.
 */
export async function POST(request: Request) {
  const corps = await lireCorpsJson(request, CORPS_MAX.court);
  if (corps.tropGros) return apiError('corps_trop_gros', 413);
  const body = corps.json as { email?: unknown } | null;
  const email = body?.email;
  if (typeof email !== 'string' || email.length > 320) return apiError('validation', 400);
  if (estDomaineJetable(email)) return apiError('adresse_non_acceptee', 403);
  return NextResponse.json({ ok: true });
}
