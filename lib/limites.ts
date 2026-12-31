// Limites et plafonds : constantes SERVEUR uniquement. Jamais envoyées au navigateur en bloc (l'API n'en renvoie que ce que
// l'interface affiche), jamais dans une variable publique du navigateur. Voir docs/quotas.md pour les modifier.

/** Recherches gratuites par compte et par mois civil (fuseau Europe/Paris). Figée en production. */
export const RECHERCHES_PAR_MOIS = 5;

/** Recherches lancées par minute et par compte (limite de débit partagée entre instances). */
export const RECHERCHES_PAR_MINUTE = 5;

/** « Affiner avec les données du bâtiment » : par recherche, et par heure et par compte. */
export const AFFINAGES_PAR_RECHERCHE = 3;
export const AFFINAGES_PAR_HEURE = 10;

/** Relances gratuites d'une même recherche (même signature) par mois et par compte : seuls les critères facultatifs changent. */
export const MODIFICATIONS_GRATUITES_PAR_MOIS = 10;

/** « Voir le bâtiment » (une seule adresse) : plus généreux, il ne coûte qu'une requête. Par heure et par compte. */
export const VOIR_BATIMENT_PAR_HEURE = 60;

/** Requêtes BDNB par mois, tous comptes confondus (quota de l'API : 10 000 par mois) : alerte puis fermeture. */
export const BDNB_ALERTE_MENSUELLE = 6500;
export const BDNB_PLAFOND_MENSUEL = 8000;

/**
 * Limite mensuelle de recherches. En production (`VERCEL_ENV === 'production'`) c'est toujours RECHERCHES_PAR_MOIS.
 * Ailleurs (previews, développement, tests), la variable serveur `LIMITE_RECHERCHES_MENSUELLE` peut la surcharger
 * (entier positif), pour tester sans épuiser le quota.
 */
export function limiteRecherchesMensuelle(env: Record<string, string | undefined> = process.env): number {
  if (env.VERCEL_ENV === 'production') return RECHERCHES_PAR_MOIS;
  const v = Number(env.LIMITE_RECHERCHES_MENSUELLE);
  return Number.isInteger(v) && v > 0 ? v : RECHERCHES_PAR_MOIS;
}

/** Recherche sans compte (lib/quota-visiteur.ts), par jour (heure de Paris). Par connexion : essais, puis recherches avec résultats. */
export const VISITEUR_ESSAIS_PAR_JOUR = 5;
export const VISITEUR_RECHERCHES_PAR_JOUR = 1;
/** Tous visiteurs confondus : recherches lancées par jour (jamais rendues : elles ont sollicité l'ADEME). */
export const VISITEUR_PLAFOND_JOURNALIER = 100;
/** Tous visiteurs confondus, par minute : tient la recherche sans compte loin de la limite de l'ADEME (docs/quotas.md). */
export const VISITEUR_PLAFOND_PAR_MINUTE = 5;
/** Adresses renvoyées à un visiteur (100 avec un compte). */
export const VISITEUR_ADRESSES_MAX = 10;
