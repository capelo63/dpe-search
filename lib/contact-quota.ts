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
  // Schéma explicite (c'est le défaut) : la requête porte `Accept-Profile: public` / `Content-Profile: public`.
  return createClient(url, key, { db: { schema: 'public' }, auth: { persistSession: false, autoRefreshToken: false } });
}

/**
 * Nature de la clé, pour le diagnostic SANS jamais en écrire la valeur : son préfixe public et sa longueur.
 * `sb_secret_` (nouvelle clé secrète), `eyJ` (JWT : ancienne clé service_role), `sb_publishable_` (clé publique, qui ne
 * convient pas ici), sinon `inconnu`.
 */
export function describeKey(key: string | undefined | null): { kind: string; length: number } {
  const k = (key ?? '').trim();
  const kind = k.startsWith('sb_secret_') ? 'sb_secret_' : k.startsWith('eyJ') ? 'eyJ' : k.startsWith('sb_publishable_') ? 'sb_publishable_' : 'inconnu';
  return { kind, length: k.length };
}

type Failure = { status?: number; error: { code?: string | null; message?: string | null; hint?: string | null } };

/**
 * Journalise l'échec d'une requête sur le compteur : statut HTTP, code, message et indication renvoyés par Supabase, et la
 * nature de la clé (préfixe public + longueur). Jamais la valeur de la clé (retirée de tout texte renvoyé, par précaution),
 * ni le message de l'utilisateur, ni son adresse e-mail : cette fonction n'en reçoit aucun.
 */
function logFailure(action: 'lecture' | 'écriture', { status, error }: Failure): void {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  const clean = (v: string | null | undefined) => {
    let t = (v ?? '').replace(/\s+/g, ' ').slice(0, 300);
    if (key.length >= 8) t = t.split(key).join('[clé]');
    return t || '-';
  };
  const { kind, length } = describeKey(key);
  console.warn(
    `[api/contact] compteur d'envois, ${action} impossible : HTTP ${status ?? '?'}, code ${clean(error.code)}, ` +
      `message « ${clean(error.message)} », indication « ${clean(error.hint)} » ; clé ${kind}…, ${length} caractères`
  );
}

/** Le compteur est-il utilisable ? Sans lui, le formulaire refuse d'envoyer (on protège le quota Brevo avant tout). */
export const quotaConfigured = (): boolean => adminClient() !== null;

/** Envois des dernières 24 h ; `null` si la base est injoignable ou refuse (le formulaire refuse alors : échec fermé). */
export async function sentLast24h(): Promise<number | null> {
  const db = adminClient();
  if (!db) return null;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error, status } = await db.from(TABLE).select('*', { count: 'exact', head: true }).gte('envoye_le', since);
  if (error) {
    logFailure('lecture', { status, error });
    return null;
  }
  if (count === null) {
    logFailure('lecture', { status, error: { message: 'réponse sans total (en-tête Content-Range absent)' } });
    return null;
  }
  return count;
}

/** Enregistre un envoi réussi (date seule, par défaut côté base). Renvoie false en cas d'échec (jamais bloquant). */
export async function recordSent(): Promise<boolean> {
  const db = adminClient();
  if (!db) return false;
  const { error, status } = await db.from(TABLE).insert({});
  if (error) logFailure('écriture', { status, error });
  return !error;
}

export const dailyCapReached = (n: number): boolean => n >= CONTACT_DAILY_CAP;
