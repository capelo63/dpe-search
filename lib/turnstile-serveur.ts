// Vérification, par NOTRE serveur, d'un jeton Cloudflare Turnstile (recherche sans compte). La connexion n'est pas concernée : son
// jeton reste vérifié par Supabase Auth (docs/captcha.md). SERVEUR uniquement : TURNSTILE_SECRET_KEY n'est jamais envoyée au
// navigateur ni journalisée. Aucune route n'appelle encore ce module.

export const TURNSTILE_VERIFICATION_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
/** Valeur `action` que le widget de la recherche devra poser : un jeton obtenu ailleurs (connexion) est refusé. */
export const TURNSTILE_ACTION_RECHERCHE = 'recherche';
const JETON_MAX = 2048;
const DELAI_MS = 5_000;

export type VerdictTurnstile = 'ok' | 'refuse' | 'indisponible';

/**
 * `refuse` : jeton absent, faux, expiré, déjà utilisé ou d'un autre usage. `indisponible` : secret absent ou refusé, Cloudflare
 * injoignable ou réponse illisible. Dans les deux cas l'appelant refuse la recherche. L'adresse IP n'est pas transmise.
 */
export async function verifierJetonTurnstile(
  jeton: unknown,
  { env = process.env, fetchFn = fetch }: { env?: Record<string, string | undefined>; fetchFn?: typeof fetch } = {}
): Promise<VerdictTurnstile> {
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    console.warn('[turnstile] TURNSTILE_SECRET_KEY absente : vérification impossible');
    return 'indisponible';
  }
  if (typeof jeton !== 'string' || jeton === '' || jeton.length > JETON_MAX) return 'refuse';
  try {
    const res = await fetchFn(TURNSTILE_VERIFICATION_URL, {
      method: 'POST',
      body: new URLSearchParams({ secret, response: jeton }),
      cache: 'no-store',
      signal: AbortSignal.timeout(DELAI_MS),
    });
    if (!res.ok) {
      console.warn(`[turnstile] vérification impossible : HTTP ${res.status}`);
      return 'indisponible';
    }
    const corps = (await res.json()) as { success?: unknown; action?: unknown; 'error-codes'?: unknown };
    if (corps.success === true) return corps.action === TURNSTILE_ACTION_RECHERCHE ? 'ok' : 'refuse';
    const codes = Array.isArray(corps['error-codes']) ? corps['error-codes'].map(String) : [];
    const panne = codes.filter((c) => ['missing-input-secret', 'invalid-input-secret', 'bad-request', 'internal-error'].includes(c));
    if (corps.success !== false || panne.length) {
      console.warn(`[turnstile] vérification impossible : ${panne.join(', ') || 'réponse inattendue'}`);
      return 'indisponible';
    }
    return 'refuse';
  } catch {
    console.warn('[turnstile] vérification impossible : réseau ou délai dépassé');
    return 'indisponible';
  }
}
