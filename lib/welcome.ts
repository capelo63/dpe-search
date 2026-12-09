// Bandeau de bienvenue après connexion : un drapeau sessionStorage posé par la reprise de recherche,
// lu et effacé au premier affichage des résultats (jamais au rechargement).
export const WELCOME_FLAG = 'ouestcebien:bienvenue';

/** Lit puis efface le drapeau : renvoie vrai une seule fois. */
export function consumeWelcomeFlag(): boolean {
  try {
    const v = window.sessionStorage.getItem(WELCOME_FLAG);
    if (!v) return false;
    window.sessionStorage.removeItem(WELCOME_FLAG);
    return true;
  } catch {
    return false;
  }
}
