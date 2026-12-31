import { COPY } from '@/lib/copy';

/**
 * Erreurs renvoyées par l'API au client : un code court et stable + un message générique en français.
 * Le détail (message Supabase, ADEME, zod…) reste dans les journaux du serveur (logServerError) et n'est jamais
 * renvoyé : ni nom de colonne, ni contrainte, ni liste de champs invalides.
 */
export type ApiErrorCode = 'validation' | 'indisponible' | 'introuvable' | 'authentification' | 'limite' | 'quota_epuise' | 'trop_rapide' | 'plafond_global' | 'adresse_non_acceptee' | 'corps_trop_gros' | 'verification' | 'visiteur_limite';

export const API_ERROR_MESSAGES: Record<ApiErrorCode, string> = {
  validation: 'Requête invalide',
  indisponible: 'Service momentanément indisponible. Réessaie dans un instant.',
  introuvable: 'Ressource introuvable',
  authentification: 'Authentification requise',
  limite: 'Trop de demandes, réessaie dans un instant.',
  quota_epuise: 'Quota épuisé.',
  trop_rapide: 'Trop de demandes en peu de temps, réessaie dans un instant.',
  plafond_global: "L'affinage est indisponible pour le moment (forte demande).",
  adresse_non_acceptee: COPY.adresseNonAcceptee,
  corps_trop_gros: 'Requête trop volumineuse.',
  verification: 'La vérification anti-robots a échoué. Réessaie.',
  visiteur_limite: "La recherche sans compte est limitée. Crée un compte pour continuer.",
};

/**
 * `extra` : champs utiles au client pour les codes de quota (`renouvellement`, `reessayerDans`, `limite`…),
 * jamais de détail interne.
 */
export function apiError(code: ApiErrorCode, status: number, message?: string, extra?: Record<string, unknown>): Response {
  return Response.json({ error: message ?? API_ERROR_MESSAGES[code], code, ...extra }, { status });
}

/** Détail technique dans les journaux du serveur seulement. N'y mettre aucune donnée personnelle (e-mail, annonce, message). */
export function logServerError(where: string, err: unknown): void {
  const e = err as { code?: unknown; message?: unknown } | null;
  const code = e && typeof e.code === 'string' ? ` (${e.code})` : '';
  const msg = e && typeof e.message === 'string' ? e.message : String(err);
  console.error(`[${where}]${code} ${msg}`);
}
