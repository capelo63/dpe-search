import { headers } from 'next/headers';
import { clientIp } from './contact-guard';
import { empreinteIp, lireRefusDuJour, rechercheVisiteurActive, type RefusDuJour } from './quota-visiteur';
import { turnstileEnabled } from './turnstile';
import { getSupabaseServerClient } from './supabase-server';

/**
 * Recherche sans compte proposée à CETTE requête : activée (RECHERCHE_VISITEUR_ACTIVE), clé de site Turnstile présente et personne
 * de connecté. Désactivée, rien n'est lu et le parcours est inchangé. SERVEUR uniquement.
 */
export async function visiteurPeutChercher(): Promise<boolean> {
  if (!rechercheVisiteurActive() || !turnstileEnabled()) return false;
  try {
    const supabase = await getSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return !user;
  } catch {
    return false; // session illisible : parcours habituel
  }
}

/** Refus déjà acquis pour la journée, pour un visiteur (lecture seule des compteurs). SERVEUR uniquement. */
export async function refusVisiteurDuJour(): Promise<RefusDuJour | null> {
  const cle = empreinteIp(clientIp(await headers()));
  return cle ? lireRefusDuJour(cle) : null;
}
