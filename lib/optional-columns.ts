// Colonnes facultatives : ajoutées par des migrations récentes. Si la migration n'a pas (encore) été jouée sur la base,
// l'insertion échoue sur « colonne inconnue » et bloquerait TOUTE la recherche. On réessaie alors sans ces colonnes
// (la recherche aboutit, le critère concerné est « non vérifié ») et on le signale (`degraded`).

/** Colonnes facultatives de `dpe_search_query`. */
export const QUERY_OPTIONAL_COLUMNS = ['energie_finale_kwh', 'nb_niveaux', 'type_bien'] as const;
/** Nom (côté `degraded` de l'API) du critère perdu quand la colonne est absente. */
export const DEGRADED_NAME: Record<string, string> = { energie_finale_kwh: 'energieFinale', ademe_conso_ef: 'energieFinale', nb_niveaux: 'nbNiveaux', ademe_portee: 'portee', type_bien: 'typeBien' };
/** Colonnes facultatives de `dpe_candidate`. */
export const CANDIDATE_OPTIONAL_COLUMNS = ['ademe_conso_ef', 'ademe_portee'] as const;

/** Postgres 42703 (undefined_column) ou PostgREST PGRST204 (colonne absente du cache de schéma). */
export function isMissingColumnError(err: { code?: string | null; message?: string | null } | null | undefined, columns: readonly string[]): boolean {
  if (!err) return false;
  if (err.code !== '42703' && err.code !== 'PGRST204') return false;
  const msg = err.message ?? '';
  // Seulement si l'erreur désigne une de NOS colonnes facultatives (jamais une autre colonne manquante : vraie panne).
  return columns.some((c) => msg.includes(c));
}

export function stripColumns<T extends Record<string, unknown>>(row: T, columns: readonly string[]): T {
  const copy: Record<string, unknown> = { ...row };
  for (const c of columns) delete copy[c];
  return copy as T;
}

/** La colonne facultative que l'erreur désigne (PostgREST n'en nomme qu'une à la fois), ou null. */
export function missingColumn(err: { code?: string | null; message?: string | null } | null | undefined, columns: readonly string[]): string | null {
  if (!isMissingColumnError(err, columns)) return null;
  return columns.find((c) => (err?.message ?? '').includes(c)) ?? null;
}
