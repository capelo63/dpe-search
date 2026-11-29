import type { ParsedAnnonce } from '@/lib/parse-annonce';

const DRAFT_KEY = 'ouestcebien:recherche-draft';

export type RechercheDraft = {
  raw: string;
  parsed: ParsedAnnonce;
};

/**
 * Pont entre le collage de l'annonce sur / et le parcours /recherche :
 * sessionStorage plutôt que l'URL (texte potentiellement long) ou un store
 * global (pas de besoin au-delà de cette seule navigation). Lu une fois au
 * montage du parcours puis effacé (lib/recent-queries.ts garde, lui, un
 * historique durable — rôle différent, pas de confusion de clé).
 */
export function writeRechercheDraft(draft: RechercheDraft): void {
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // sessionStorage indisponible : le parcours démarrera simplement sans
    // pré-remplissage, pas bloquant.
  }
}

export function readAndClearRechercheDraft(): RechercheDraft | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(DRAFT_KEY);
    return JSON.parse(raw) as RechercheDraft;
  } catch {
    return null;
  }
}
