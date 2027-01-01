import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { liberer, lire, reserver } from '@/lib/quota';
import { VISITEUR_ESSAIS_PAR_JOUR, VISITEUR_PLAFOND_JOURNALIER, VISITEUR_PLAFOND_PAR_MINUTE, VISITEUR_RECHERCHES_PAR_JOUR } from '@/lib/limites';

// Limites de la recherche sans compte. SERVEUR uniquement (node:crypto). Appelé par POST /api/visiteur/recherche.
// L'adresse IP n'est jamais enregistrée ni journalisée : la clé des compteurs est son HMAC avec VISITEUR_IP_SECRET,
// purgée au bout de 2 jours (supabase/migrations/20261231_visiteurs_purge.sql).

/** La recherche sans compte est désactivée tant que RECHERCHE_VISITEUR_ACTIVE ne vaut pas « true » (casse et espaces ignorés). */
export const rechercheVisiteurActive = (env: Record<string, string | undefined> = process.env): boolean => env.RECHERCHE_VISITEUR_ACTIVE?.trim().toLowerCase() === 'true';

/** IPv6 ramenée à son préfixe /64 (une connexion en change librement la suite) ; IPv4 « mappée » ramenée à l'IPv4. `null` : illisible. */
export function reseauIp(ip: string): string | null {
  const brute = ip.trim().toLowerCase().replace(/%.*$/, '');
  const mappee = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(brute)?.[1];
  if (mappee && isIP(mappee) === 4) return mappee;
  if (isIP(brute) === 4) return brute;
  if (isIP(brute) !== 6) return null;
  const [tete, queue] = brute.split('::');
  const debut = tete ? tete.split(':') : [];
  const fin = queue ? queue.split(':') : [];
  const groupes = queue === undefined ? debut : [...debut, ...Array(Math.max(0, 8 - debut.length - fin.length)).fill('0'), ...fin];
  return `${groupes.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}

/** Clé de compteur d'une connexion. `null` : secret absent (ou trop court) ou adresse illisible : l'appelant refuse. */
export function empreinteIp(ip: string, env: Record<string, string | undefined> = process.env): string | null {
  const secret = env.VISITEUR_IP_SECRET?.trim();
  const reseau = reseauIp(ip);
  return secret && secret.length >= 32 && reseau ? `ip:${createHmac('sha256', secret).update(reseau).digest('hex')}` : null;
}

export type RaisonRefus = 'essais' | 'recherche' | 'affluence' | 'plafond' | 'illisible';

export type ReservationVisiteur =
  | { ok: true; /** C'était le dernier essai du jour de cette connexion. */ dernierEssai: boolean; rendreResultat: () => Promise<boolean> }
  | { ok: false; raison: RaisonRefus; renouvellement: string | null; reessayerDans: number | null };

const refus = (raison: RaisonRefus, r?: { renouvellement: string | null; reessayerDans: number | null }): ReservationVisiteur => ({
  ok: false,
  raison,
  renouvellement: r?.renouvellement ?? null,
  reessayerDans: r?.reessayerDans ?? null,
});

/**
 * Réserve une recherche visiteur : essai de la connexion, recherche de la connexion, puis plafonds de tous les visiteurs
 * (minute, jour). `rendreResultat` rend la seule recherche de la connexion (aucune adresse trouvée, ou panne) ; l'essai et les
 * plafonds restent comptés. Refus dû à l'affluence : l'essai et la recherche sont rendus. Compteur illisible : refus (échec fermé).
 */
export async function reserverRechercheVisiteur(cle: string): Promise<ReservationVisiteur> {
  const essai = await reserver('visiteur_essai', cle, 'jour', VISITEUR_ESSAIS_PAR_JOUR);
  if (!essai) return refus('illisible');
  if (!essai.ok) return refus('essais', essai);

  const resultat = await reserver('visiteur_resultat', cle, 'jour', VISITEUR_RECHERCHES_PAR_JOUR);
  if (!resultat) return refus('illisible');
  if (!resultat.ok) return refus('recherche', resultat);
  const rendreResultat = () => liberer('visiteur_resultat', cle, resultat.periode);
  const rendreTout = () => Promise.all([rendreResultat(), liberer('visiteur_essai', cle, essai.periode)]);

  // Même portée pour les deux plafonds (périodes différentes) : purgés tous les deux au bout de 2 jours.
  const minute = await reserver('visiteur_global', 'minute', 'minute', VISITEUR_PLAFOND_PAR_MINUTE);
  if (!minute?.ok) {
    await rendreTout();
    return minute ? refus('affluence', minute) : refus('illisible');
  }
  const global = await reserver('visiteur_global', 'all', 'jour', VISITEUR_PLAFOND_JOURNALIER);
  if (!global?.ok) {
    await rendreTout();
    if (!global) return refus('illisible');
    const premiere = await reserver('visiteur_alerte', 'ferme', 'jour', 1, 1);
    if (premiere?.ok) console.warn(`[quota] recherche sans compte : plafond du jour atteint (${global.valeur} recherches)`);
    return refus('plafond', global);
  }
  return { ok: true, dernierEssai: essai.valeur >= VISITEUR_ESSAIS_PAR_JOUR, rendreResultat };
}

/** Refus qui vaut jusqu'à la fin de la journée (le même envoi refait serait refusé). */
export type RefusDuJour = 'essais' | 'recherche' | 'plafond';

/**
 * Lecture seule, sans rien réserver : la prochaine recherche de cette connexion serait-elle refusée pour la journée ? Sert à ne
 * pas proposer un envoi perdu après un rechargement. Compteur illisible : `null`, la réservation reste juge.
 */
export async function lireRefusDuJour(cle: string): Promise<RefusDuJour | null> {
  const [essais, resultat, global] = await Promise.all([
    lire('visiteur_essai', cle, 'jour'),
    lire('visiteur_resultat', cle, 'jour'),
    lire('visiteur_global', 'all', 'jour'),
  ]);
  if (essais && essais.valeur >= VISITEUR_ESSAIS_PAR_JOUR) return 'essais';
  if (resultat && resultat.valeur >= VISITEUR_RECHERCHES_PAR_JOUR) return 'recherche';
  if (global && global.valeur >= VISITEUR_PLAFOND_JOURNALIER) return 'plafond';
  return null;
}
