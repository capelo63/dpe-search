/**
 * Suivi des enregistrements de « Gardée » / « Écartée » dans l'onglet. L'interface les affiche avant la réponse du serveur, et
 * Next garde en mémoire les pages déjà vues (« Retour ») : une page peut donc montrer un état dépassé. Module partagé : il
 * survit à la navigation entre les pages.
 */
const enCours = new Set<Promise<unknown>>();
let dejaEnregistre = false;

/** Suit un enregistrement jusqu'à sa réponse (réussie ou non). */
export async function suivreEnregistrement<T>(p: Promise<T>): Promise<T> {
  dejaEnregistre = true;
  enCours.add(p);
  try {
    return await p;
  } finally {
    enCours.delete(p);
  }
}

export const aucunEnregistrementEnCours = () => enCours.size === 0;

/** Vrai si une page rendue par le serveur doit être relue à son ouverture (un statut a pu changer depuis son rendu). */
export const pagePeutEtrePerimee = () => dejaEnregistre && enCours.size === 0;

/** À attendre avant de lire des statuts depuis le navigateur. */
export async function attendreEnregistrements(): Promise<void> {
  await Promise.allSettled([...enCours]);
}
