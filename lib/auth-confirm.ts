// Page /auth/confirm : lien de connexion indépendant du navigateur (token_hash + verifyOtp côté serveur).

/** Types acceptés pour une connexion par lien (jamais recovery / invite / email_change). */
export const CONFIRM_TYPES = ['email', 'magiclink', 'signup'] as const;
export type ConfirmType = (typeof CONFIRM_TYPES)[number];

/** Forme d'un token_hash Supabase (hachage hexadécimal ; on tolère base64url), longueur bornée. */
const TOKEN_HASH_RE = /^[A-Za-z0-9_-]{16,128}$/;

export function parseConfirmParams(tokenHash: string | null | undefined, type: string | null | undefined): { tokenHash: string; type: ConfirmType } | null {
  if (!tokenHash || !TOKEN_HASH_RE.test(tokenHash)) return null;
  if (!type || !(CONFIRM_TYPES as readonly string[]).includes(type)) return null;
  return { tokenHash, type: type as ConfirmType };
}
