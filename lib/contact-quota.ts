import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { CONTACT_DAILY_CAP } from '@/lib/contact';

// Plafond global d'envois du formulaire (CONTACT_DAILY_CAP par 24 h glissantes), compté dans la table
// `dpe_contact_envoi` : une ligne par envoi réussi, avec sa date et RIEN d'autre (ni message, ni e-mail, ni IP).
// La table est fermée au public (RLS activée, aucune policy, aucun droit pour anon/authenticated :
// supabase/migrations/20261217_dpe_contact_envoi.sql) ; l'accès se fait ici, côté serveur, avec la clé « service
// role » (SUPABASE_SERVICE_ROLE_KEY, variable serveur uniquement), qui contourne la RLS. Cette clé n'est utilisée
// QUE pour cette table et jamais envoyée au navigateur.

export const TABLE = 'dpe_contact_envoi';

function adminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Le compteur est-il utilisable ? Sans lui, le formulaire refuse d'envoyer (on protège le quota Brevo avant tout). */
export const quotaConfigured = (): boolean => adminClient() !== null;

/** Envois des dernières 24 h ; `null` si la base est injoignable ou refuse (le formulaire refuse alors : échec fermé). */
export async function sentLast24h(): Promise<number | null> {
  const db = adminClient();
  if (!db) return null;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error } = await db.from(TABLE).select('*', { count: 'exact', head: true }).gte('envoye_le', since);
  return error || count === null ? null : count;
}

/** Enregistre un envoi réussi (date seule, par défaut côté base). Renvoie false en cas d'échec (jamais bloquant). */
export async function recordSent(): Promise<boolean> {
  const db = adminClient();
  if (!db) return false;
  const { error } = await db.from(TABLE).insert({});
  return !error;
}

export const dailyCapReached = (n: number): boolean => n >= CONTACT_DAILY_CAP;
