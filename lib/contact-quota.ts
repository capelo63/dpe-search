import { CONTACT_DAILY_CAP } from '@/lib/contact';

// Plafond global d'envois du formulaire (CONTACT_DAILY_CAP par 24 h glissantes), compté dans la table
// `dpe_contact_envoi` : une ligne par envoi réussi, avec sa date et RIEN d'autre (ni message, ni e-mail, ni IP).
// La table est fermée au public (RLS activée, aucune policy, aucun droit pour anon/authenticated :
// supabase/migrations/20261217_dpe_contact_envoi.sql) ; l'accès se fait ici, côté serveur, avec la clé secrète
// (SUPABASE_SERVICE_ROLE_KEY, variable serveur uniquement), qui contourne la RLS. Cette clé n'est utilisée QUE pour
// cette table et jamais envoyée au navigateur.
//
// Appel direct à l'API REST (PostgREST), sans @supabase/supabase-js : la clé n'est envoyée QUE dans l'en-tête `apikey`,
// jamais en `Authorization: Bearer`. Une clé `sb_secret_…` n'est pas un JWT : la passerelle Supabase la convertit elle-même
// pour PostgREST. Constat en preview avec supabase-js, qui l'envoie dans les deux en-têtes : 403 à réponse vide, venue de
// la passerelle (pas de PostgREST). Hypothèse : le Bearer non-JWT est refusé ; l'appel avec `apikey` seul l'écarte.

export const TABLE = 'dpe_contact_envoi';
const TIMEOUT_MS = 10_000;

function config(): { base: string; key: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  return { base: url.replace(/\/+$/, ''), key };
}

/** Le compteur est-il utilisable ? Sans lui, le formulaire refuse d'envoyer (on protège le quota Brevo avant tout). */
export const quotaConfigured = (): boolean => config() !== null;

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

type Failure = { status: number; code?: string | null; message?: string | null; hint?: string | null };

/**
 * Journalise l'échec d'une requête sur le compteur : statut HTTP, code, message et indication renvoyés (par PostgREST ou
 * la passerelle), et la nature de la clé (préfixe public + longueur). Jamais la valeur de la clé (retirée de tout texte
 * renvoyé, par précaution), ni le message de l'utilisateur, ni son adresse e-mail : cette fonction n'en reçoit aucun.
 */
function logFailure(action: 'lecture' | 'écriture', f: Failure): void {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  const clean = (v: string | null | undefined) => {
    let t = (v ?? '').replace(/\s+/g, ' ').slice(0, 300);
    if (key.length >= 8) t = t.split(key).join('[clé]');
    return t || '-';
  };
  const { kind, length } = describeKey(key);
  console.warn(
    `[api/contact] compteur d'envois, ${action} impossible : HTTP ${f.status}, code ${clean(f.code)}, ` +
      `message « ${clean(f.message)} », indication « ${clean(f.hint)} » ; clé ${kind}…, ${length} caractères`
  );
}

type Reply = { status: number; ok: boolean; contentRange: string | null; error: Omit<Failure, 'status'> };

/** Requête REST avec les seuls en-têtes voulus : `apikey` (la clé), profils de schéma, jamais `Authorization`. */
async function rest(method: 'GET' | 'POST', query: string, headers: Record<string, string>, body?: string): Promise<Reply> {
  const cfg = config()!;
  let res: Response;
  try {
    res = await fetch(`${cfg.base}/rest/v1/${TABLE}${query}`, {
      method,
      headers: { apikey: cfg.key, accept: 'application/json', ...headers },
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const timeout = (err as Error)?.name === 'TimeoutError';
    return { status: 0, ok: false, contentRange: null, error: { message: timeout ? 'délai dépassé' : `réseau : ${(err as Error)?.message ?? 'échec'}` } };
  }
  const contentRange = res.headers.get('content-range');
  if (res.ok) return { status: res.status, ok: true, contentRange, error: {} };
  // Erreur PostgREST : JSON { code, message, details, hint }. Réponse de la passerelle : souvent vide ou texte brut.
  const text = await res.text().catch(() => '');
  try {
    const j = JSON.parse(text) as { code?: string; message?: string; hint?: string };
    return { status: res.status, ok: false, contentRange, error: { code: j.code ?? null, message: j.message ?? null, hint: j.hint ?? null } };
  } catch {
    return { status: res.status, ok: false, contentRange, error: { message: text || null } };
  }
}

/** Envois des dernières 24 h ; `null` si la base est injoignable ou refuse (le formulaire refuse alors : échec fermé). */
export async function sentLast24h(): Promise<number | null> {
  if (!config()) return null;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  // Une seule ligne demandée (Range 0-0) : le total vient de l'en-tête Content-Range (« 0-0/12 » ou « */0 »), grâce à
  // Prefer: count=exact. Une requête GET (plutôt que HEAD) pour que le corps d'une erreur reste lisible.
  const r = await rest('GET', `?select=envoye_le&envoye_le=gte.${encodeURIComponent(since)}`, {
    'accept-profile': 'public',
    prefer: 'count=exact',
    'range-unit': 'items',
    range: '0-0',
  });
  if (!r.ok) {
    logFailure('lecture', { status: r.status, ...r.error });
    return null;
  }
  const total = /\/(\d+)$/.exec(r.contentRange ?? '')?.[1];
  if (total === undefined) {
    logFailure('lecture', { status: r.status, message: 'réponse sans total (en-tête Content-Range absent ou illisible)' });
    return null;
  }
  return Number(total);
}

/** Enregistre un envoi réussi (date seule, par défaut côté base). Renvoie false en cas d'échec (jamais bloquant). */
export async function recordSent(): Promise<boolean> {
  if (!config()) return false;
  const r = await rest('POST', '', { 'content-profile': 'public', 'content-type': 'application/json', prefer: 'return=minimal' }, '{}');
  if (!r.ok) logFailure('écriture', { status: r.status, ...r.error });
  return r.ok;
}

export const dailyCapReached = (n: number): boolean => n >= CONTACT_DAILY_CAP;
