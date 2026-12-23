import { BIG_CITIES } from '@/lib/arrondissements';

// Bornes de taille des entrées publiques. Partagées par les schémas (types/dpe.ts, routes) et les champs de saisie.

/** Codes postaux par recherche, avant validation de chacun : la plus grande ville à arrondissements en entier (Paris : 21). */
export const CODES_POSTAUX_LISTE_MAX = Math.max(...Object.values(BIG_CITIES).map((v) => v.codes.length));
export const CODE_POSTAL_LONGUEUR = 5;

export const LIEN_ANNONCE_MAX = 2048;
export const AGENCE_MAX = 100;
export const NOTES_MAX = 2000;
/** Valeur numérique collée depuis une annonce (« 206 kWh/m²/an EP »). */
export const NOMBRE_SAISI_MAX = 100;
/** Identifiant (UUID : 36 caractères). */
export const IDENTIFIANT_MAX = 64;
/** Décalage de pagination de l'historique. */
export const HISTORIQUE_DECALAGE_MAX = 100_000;

/** Tailles maximales du corps JSON, en octets, par route. */
export const CORPS_MAX = {
  /** Notes (2 000 caractères, échappements compris) et lien (2 048) tiennent largement. */
  recherche: 32 * 1024,
  /** Message de 2 000 caractères, adresse, sujet. */
  contact: 32 * 1024,
  /** Un statut, un identifiant ou une adresse e-mail. */
  court: 4 * 1024,
} as const;
