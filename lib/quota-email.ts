import { createHmac } from 'node:crypto';
import { normaliserEmail } from '@/lib/email-normalise';
import { reserver } from '@/lib/quota';

// Clé du quota mensuel par adresse e-mail normalisée. SERVEUR uniquement : séparé de lib/quota.ts, qui est aussi
// embarqué (via lib/bdnb.ts) dans le code du navigateur, où `node:crypto` n'existe pas.

/** Empreinte HMAC-SHA256 de l'adresse normalisée (préfixe « e: »). `null` : adresse invalide ou secret absent. */
export function empreinteEmail(email: unknown, secret: string | undefined): string | null {
  const normalisee = normaliserEmail(email);
  const pepper = secret?.trim();
  return normalisee && pepper ? `e:${createHmac('sha256', pepper).update(normalisee).digest('hex')}` : null;
}

/**
 * Clé du compteur mensuel de recherches (`recherche_mois`) : empreinte de l'adresse normalisée, pour que les alias d'une
 * même boîte partagent le quota. Jamais l'adresse en clair. Repli sur l'identifiant utilisateur si l'adresse est invalide
 * ou si QUOTA_EMAIL_PEPPER est absent (avertissement une fois par jour). Les autres compteurs restent par compte.
 */
export async function cleQuotaRecherches(user: { id: string; email?: string | null }, env: Record<string, string | undefined> = process.env): Promise<string> {
  if (!env.QUOTA_EMAIL_PEPPER?.trim()) {
    const premiere = await reserver('quota_alerte', 'pepper', 'jour', 1, 1);
    if (premiere?.ok) console.warn('[quota] QUOTA_EMAIL_PEPPER absente : quota mensuel compté par compte, les alias d’une même adresse ne sont pas rapprochés');
    return user.id;
  }
  return empreinteEmail(user.email, env.QUOTA_EMAIL_PEPPER) ?? user.id;
}
