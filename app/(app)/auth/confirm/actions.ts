'use server';

import { redirect } from 'next/navigation';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { sanitizeNextPath, withConnected } from '@/lib/safe-redirect';
import { parseConfirmParams } from '@/lib/auth-confirm';

/**
 * Appelée UNIQUEMENT par le clic sur « Me connecter » (jamais au chargement de la page : les messageries
 * préchargent les liens, et le jeton est à usage unique). Valide le token_hash côté serveur avec le client
 * SSR (pose les cookies de session), puis redirige vers `next` nettoyé — mêmes règles que /auth/callback :
 * jamais d'adresse externe, critères de recherche validés.
 */
export async function confirmLogin(formData: FormData): Promise<void> {
  const next = sanitizeNextPath(String(formData.get('next') ?? ''));
  const parsed = parseConfirmParams(String(formData.get('token_hash') ?? ''), String(formData.get('type') ?? ''));
  const back = `/auth/confirm?erreur=1&next=${encodeURIComponent(next)}`;
  if (!parsed) redirect(back);
  let ok = false;
  try {
    const supabase = await getSupabaseServerClient();
    const { error } = await supabase.auth.verifyOtp({ token_hash: parsed.tokenHash, type: parsed.type });
    ok = !error;
  } catch {
    ok = false;
  }
  // redirect() lève une exception de contrôle : hors du try.
  redirect(ok ? withConnected(next) : back);
}
