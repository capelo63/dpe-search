// Source unique des textes éditoriaux (ton « Where is le bien ? »). Le nom et
// le logo restent dans lib/brand.ts. Changer le ton ou le nom plus tard =
// éditer ce fichier, aucun de ces textes n'est en dur dans un composant.
//
// Règle de fond : on ne promet jamais « l'adresse exacte » — le produit
// propose des adresses probables.

export const COPY = {
  home: {
    eyebrow: 'Pour les acheteurs et les curieux',
    // Le H1 et la réponse sont en anglais dans une page française : le
    // composant les entoure d'un lang="en". « le bien » est surligné
    // (marqueur jaune).
    h1Before: 'Where is ',
    h1Highlight: 'le bien',
    // Espace insécable avant « ? » : évite un retour à la ligne orphelin.
    h1After: ' ?',
    answer: 'Le bien is in the quartier !',
    // Texte actuel conservé tel quel : il décrit ce que fait l'outil.
    cta: 'Trouver les adresses',
    explainer:
      "Colle l'annonce, réponds à trois questions sur le diagnostic énergétique, et vois les logements qui correspondent, sur une carte.",
  },

  results: {
    // Un seul titre dans tous les cas (en anglais : lang="en" côté page).
    title: 'Le bien is in the quartier !',
    // Annonces dont la date ou la surface saisie ne correspond à aucun
    // logement : dit avant d'afficher d'éventuels candidats « Peu probable ».
    noDateMatch: 'Aucun logement ne correspond à cette date.',
    noSurfaceMatch: 'Aucun logement ne correspond à cette surface (±2 %).',
    unlikelyOnly: 'Les adresses ci-dessous sont peu probables : un critère saisi ne correspond pas.',
    // Données bâtiment (BDNB) indisponibles pour certains candidats (timeout,
    // bâtiment non apparié…) : les critères concernés restent « non vérifiés ».
    bdnbUnavailable:
      "Certaines informations sur les bâtiments n'ont pas pu être récupérées. Les critères concernés sont affichés « non vérifiés ».",
    diagnostics: (n: number) => `${n} diagnostics`,
    confirmed: 'Confirmé',
    contradicted: 'Contredit',
    unverified: 'Non vérifié',
  },

  // Décompte affiché sous le titre des résultats : « probables », jamais
  // « exactes » (le produit propose des adresses probables).
  resultsCount: (n: number) => `${n} adresse${n !== 1 ? 's' : ''} probable${n !== 1 ? 's' : ''}`,

  empty: {
    title: 'Le bien reste introuvable.',
    text: "Aucune adresse ne correspond à ces critères. Essaie d'élargir le quartier ou de retirer l'étage.",
  },

  login: {
    rateLimited: 'Patiente une minute avant de redemander un lien.',
    sendFailed: 'Impossible d’envoyer le lien pour le moment. Réessaie dans un instant.',
  },

  meta: {
    title: 'Where is le bien ? — retrouve les adresses probables d’une annonce',
    description:
      "Retrouve les adresses probables d'une annonce immobilière à partir de son diagnostic énergétique.",
  },
};

/**
 * Nom d'arrondissement affiché pour un code postal marseillais
 * (13004 -> « Marseille 4e », 13001 -> « Marseille 1er »). `null` si le code
 * n'est pas 130NN avec NN entre 01 et 16 : on n'invente jamais de nom.
 * Seuls les arrondissements existent comme données : pas de noms de
 * quartiers fins.
 */
export function districtLabel(codePostal: string): string | null {
  const m = /^130(0[1-9]|1[0-6])$/.exec(codePostal);
  if (!m) return null;
  const n = Number(m[1]);
  return `Marseille ${n}${n === 1 ? 'er' : 'e'}`;
}

/**
 * Sous-titre de l'écran résultats : « Marseille 4e · N adresses probables »
 * si tous les candidats sont dans le même arrondissement et que la
 * recherche n'est pas « Tout Marseille » ; sinon « N adresses probables ».
 */
export function resultsSubtitle(
  candidatePostalCodes: string[],
  chercherToutMarseille: boolean
): string {
  const count = COPY.resultsCount(candidatePostalCodes.length);
  const distinct = Array.from(new Set(candidatePostalCodes));
  const label = !chercherToutMarseille && distinct.length === 1 ? districtLabel(distinct[0]) : null;
  return label ? `${label} · ${count}` : count;
}
