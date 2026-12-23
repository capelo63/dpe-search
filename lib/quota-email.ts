import { createHmac } from 'node:crypto';
import { normaliserEmail } from '@/lib/email-normalise';
import { liberer, lire, reserver, type Reservation } from '@/lib/quota';
import { limiteRecherchesMensuelle } from '@/lib/limites';

// Compteur mensuel de recherches (`recherche_mois`), clé par adresse e-mail normalisée. SEUL module qui construit sa clé :
// réservation, remboursement et lecture reçoivent l'utilisateur, jamais une clé. SERVEUR uniquement : séparé de lib/quota.ts, qui est aussi
// embarqué (via lib/bdnb.ts) dans le code du navigateur, où `node:crypto` n'existe pas.

type Titulaire = { id: string; email?: string | null };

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
async function cleQuotaRecherches(user: Titulaire, env: Record<string, string | undefined> = process.env): Promise<string> {
  if (!env.QUOTA_EMAIL_PEPPER?.trim()) {
    const premiere = await reserver('quota_alerte', 'pepper', 'jour', 1, 1);
    if (premiere?.ok) console.warn('[quota] QUOTA_EMAIL_PEPPER absente : quota mensuel compté par compte, les alias d’une même adresse ne sont pas rapprochés');
    return user.id;
  }
  return empreinteEmail(user.email, env.QUOTA_EMAIL_PEPPER) ?? user.id;
}

export type QuotaRecherches = { utilisees: number; limite: number; restantes: number; renouvellement: string | null };

/** Recherches décomptées ce mois-ci pour cet utilisateur (lecture seule). `null` : compteur illisible. */
export async function lireQuotaRecherches(user: Titulaire): Promise<QuotaRecherches | null> {
  const l = await lire('recherche_mois', await cleQuotaRecherches(user), 'mois');
  if (!l) return null;
  const limite = limiteRecherchesMensuelle();
  return { utilisees: l.valeur, limite, restantes: Math.max(0, limite - l.valeur), renouvellement: l.renouvellement };
}

/** Réserve une recherche du mois. `rembourser` rend la réservation, sur la même clé et la même période. `null` : illisible. */
export async function reserverRechercheMois(user: Titulaire): Promise<(Reservation & { rembourser: () => Promise<boolean> }) | null> {
  const cle = await cleQuotaRecherches(user);
  const r = await reserver('recherche_mois', cle, 'mois', limiteRecherchesMensuelle());
  return r && { ...r, rembourser: () => liberer('recherche_mois', cle, r.periode) };
}
