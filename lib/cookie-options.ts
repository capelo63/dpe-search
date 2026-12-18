/**
 * Options explicites des cookies de session Supabase (serveur, middleware et navigateur).
 * Pas de httpOnly : le client navigateur Supabase doit lire la session. `secure` en production seulement
 * (le développement local se fait en HTTP).
 */
export const SUPABASE_COOKIE_OPTIONS = {
  path: '/',
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
};
