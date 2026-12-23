import { NextResponse } from 'next/server';
import { apiError } from '@/lib/api-error';
import { estDomaineJetable } from '@/lib/domaines-jetables';

/**
 * Contrôle préalable de la page de connexion, avant l'envoi du lien : refuse les adresses jetables avec un message clair.
 * Confort seulement (contournable en appelant Supabase directement) : le contrôle qui fait foi est celui du lancement
 * d'une recherche (POST /api/queries). Public, sans effet : rien n'est enregistré ni journalisé.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
  const email = body?.email;
  if (typeof email !== 'string' || email.length > 320) return apiError('validation', 400);
  if (estDomaineJetable(email)) return apiError('adresse_non_acceptee', 403);
  return NextResponse.json({ ok: true });
}
