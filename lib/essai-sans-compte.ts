import { rechercheVisiteurActive } from './quota-visiteur';
import { turnstileEnabled } from './turnstile';

/**
 * La recherche sans compte est-elle ouverte sur ce déploiement ? Tant que non, aucune page ne l'annonce (accueil, « Comment ça
 * marche », politique de confidentialité, CGU). SERVEUR uniquement.
 */
export const essaiSansCompteOuvert = (): boolean => rechercheVisiteurActive() && turnstileEnabled();
