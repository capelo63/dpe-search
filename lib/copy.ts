// Source unique des textes éditoriaux (ton « Where is bien ? »). Le nom et
// le logo restent dans lib/brand.ts. Changer le ton ou le nom plus tard =
// éditer ce fichier, aucun de ces textes n'est en dur dans un composant.
//
// Règle de fond : on ne promet jamais « l'adresse exacte » — le produit
// propose des adresses probables.

export const COPY = {
  home: {
    eyebrow: 'Pour les acheteurs et les curieux',
    // Le H1 est en anglais dans une page française : le composant l'entoure
    // d'un <span lang="en">. "bien" est surligné (marqueur jaune).
    h1Before: 'Where is ',
    h1Highlight: 'bien',
    // Espace insécable avant « ? » : évite un retour à la ligne orphelin.
    h1After: ' ?',
    answer: 'Le bien est dans ce quartier !',
    // Texte actuel conservé tel quel : il décrit ce que fait l'outil.
    explainer:
      "Colle l'annonce, réponds à trois questions sur le diagnostic énergétique, et vois les logements qui correspondent, sur une carte.",
  },

  results: {
    // Un seul arrondissement à l'écran : suivi de son nom en sous-titre.
    titleOneDistrict: 'Le bien est dans ce quartier !',
    // Plusieurs arrondissements ou « Tout Marseille » : jamais de nom.
    titleManyDistricts: 'Le bien est dans le quartier !',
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
    title: 'Where is bien ? — retrouve l’adresse d’une annonce',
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
 * Titre de l'écran résultats, calculé à partir des candidats retournés.
 * `district` n'est renseigné que dans le cas « un seul arrondissement » ;
 * « Tout Marseille » donne toujours la formule sans nom de quartier.
 */
export function resultsHeading(
  candidatePostalCodes: string[],
  chercherToutMarseille: boolean
): { title: string; district: string | null } {
  const distinct = Array.from(new Set(candidatePostalCodes));
  const label = distinct.length === 1 ? districtLabel(distinct[0]) : null;
  if (chercherToutMarseille || label == null) {
    return { title: COPY.results.titleManyDistricts, district: null };
  }
  return { title: COPY.results.titleOneDistrict, district: label };
}
