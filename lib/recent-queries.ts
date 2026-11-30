// Confort d'affichage uniquement, jamais une source de données : ce
// localStorage ne contient QUE des UUID de recherche (jamais leur contenu —
// pas de code postal, de valeurs DPE, d'URL/agence d'annonce ni de notes),
// pour que /app/historique/page.tsx sache quels ids demander à
// POST /api/queries/batch, qui lui lit en base via un client lié à la
// session et donc soumis aux policies RLS (supabase/migrations/
// 20261130_rls_strict.sql) : la liste réellement affichée à l'écran est
// toujours celle que l'utilisateur courant a le droit de voir, jamais celle
// que ce localStorage énumère. Sur un navigateur partagé entre deux
// comptes, un id appartenant à l'autre compte peut rester dans cette liste,
// mais ne révèle rien (UUID opaque) et est silencieusement retiré au
// premier chargement de /historique sous l'autre session, puisqu'il
// ressort alors comme `missing` (filtré par RLS, indiscernable d'un id
// inexistant) — cf. removeRecentQueries() ci-dessous, appelée par
// app/(app)/historique/page.tsx avec ce champ `missing`.

const STORAGE_KEY = 'dpe-search:recent-queries';
const MAX_ENTRIES = 50;

function readIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function writeIds(ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // localStorage indisponible (navigation privée stricte, quota dépassé...) : no-op
  }
}

export function getRecentQueryIds(): string[] {
  return readIds();
}

/**
 * Ajoute (ou fait remonter en tête si déjà présent) un queryId. Le
 * dédoublonnage par id est nécessaire ici : /app/shortlist/[queryId] appelle
 * cette fonction à chaque affichage (y compris en revisitant une même
 * shortlist plusieurs fois), sans quoi le plafond de 50 entrées se ferait
 * rapidement écraser par des doublons du même id plutôt que par de
 * nouvelles recherches — sans rapport avec le "pas de dédoublonnage" de
 * l'affichage historique, qui lui porte sur des queries différentes.
 */
export function addRecentQuery(id: string): void {
  if (typeof window === 'undefined') return;
  const existing = readIds().filter((existingId) => existingId !== id);
  writeIds([id, ...existing].slice(0, MAX_ENTRIES));
}

/** Retire silencieusement des ids devenus introuvables en base (cf. champ `missing` de POST /api/queries/batch). */
export function removeRecentQueries(ids: string[]): void {
  if (typeof window === 'undefined' || ids.length === 0) return;
  const toRemove = new Set(ids);
  writeIds(readIds().filter((id) => !toRemove.has(id)));
}

export function clearRecentQueries(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // no-op
  }
}
