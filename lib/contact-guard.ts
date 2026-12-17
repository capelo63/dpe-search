import { CONTACT_IP_LIMIT, CONTACT_IP_WINDOW_MS } from '@/lib/contact';

// Limite par adresse IP : CONTACT_IP_LIMIT envois par heure, compteur en mémoire de l'instance serveur.
// ⚠️ Protection d'appoint, PAS fiable à elle seule en serverless : chaque instance a son compteur (une instance
// froide repart de zéro, plusieurs instances en parallèle ne se voient pas) et l'adresse IP vient d'un en-tête que
// l'hébergeur renseigne. C'est le plafond global (lib/contact-quota.ts, en base) qui protège réellement le quota Brevo.
// Les adresses IP ne sont ni journalisées ni conservées au-delà de la fenêtre : elles ne servent qu'à ce compteur.

const hits = new Map<string, number[]>();

/** Adresse IP du client (en-têtes posés par l'hébergeur) ; une valeur commune « inconnue » si absente. */
export function clientIp(headers: Headers): string {
  const fwd = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return fwd || headers.get('x-real-ip')?.trim() || 'inconnue';
}

/** Enregistre une tentative d'envoi ; `false` si l'adresse a déjà atteint la limite sur la fenêtre. */
export function ipAllows(ip: string, now = Date.now()): boolean {
  for (const [k, list] of hits) {
    const fresh = list.filter((t) => now - t < CONTACT_IP_WINDOW_MS);
    if (fresh.length) hits.set(k, fresh);
    else hits.delete(k);
  }
  const list = hits.get(ip) ?? [];
  if (list.length >= CONTACT_IP_LIMIT) return false;
  list.push(now);
  hits.set(ip, list);
  return true;
}

/** Pour les tests. */
export const resetIpLimit = (): void => hits.clear();
