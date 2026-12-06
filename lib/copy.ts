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
    // Tous les candidats sont « Peu probable » : titre en français, sans « probables ».
    notFoundTitle: "On n'a pas trouvé le bien.",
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
    // Plus d'adresses trouvées que la limite : seules les meilleures sont gardées.
    bestAddresses: (shown: number, total: number) => `${shown} meilleures adresses sur ${total}`,
    inDpe: (conso: string, ges: string | null) => `${conso} kWh/m²/an${ges ? ` · ${ges} kg CO₂/m²/an` : ''} dans le DPE`,
    confirmed: 'Confirmé',
    contradicted: 'Contredit',
    unverified: 'Non vérifié',
  },

  // Décompte affiché sous le titre des résultats : « probables », jamais
  // « exactes » (le produit propose des adresses probables).
  resultsCount: (n: number) => `${n} adresse${n !== 1 ? 's' : ''} probable${n !== 1 ? 's' : ''}`,

  empty: {
    title: 'Le bien reste introuvable.',
    text: "Aucune adresse ne correspond à ces critères. Essaie d'élargir le quartier.",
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

/** Étage affiché : « Rez-de-chaussée » pour 0, sinon « Étage N ». */
export function etageLabel(etage: number): string {
  return etage === 0 ? 'Rez-de-chaussée' : `Étage ${etage}`;
}

// Critères discriminants, tournés pour « ne correspond à … ».
const UNMATCHED_PHRASES: Record<string, string> = {
  surface: 'à la surface',
  date: 'à la date',
  annee: "à l'année de construction",
  niveaux: "au nombre d'étages",
  lots: 'au nombre de logements',
};

/**
 * Sous-titre quand tous les candidats sont « Peu probable » :
 * « N adresses ont le même DPE, mais aucune ne correspond à la surface ni à la date. »
 * `unmatchedKeys` : critères contredits et confirmés par aucun candidat.
 */
export function noMatchSubtitle(n: number, unmatchedKeys: string[]): string {
  const items = unmatchedKeys.map((k) => UNMATCHED_PHRASES[k]).filter((v): v is string => Boolean(v));
  const head = `${n} adresse${n > 1 ? 's' : ''} ${n > 1 ? 'ont' : 'a'} le même DPE, mais`;
  if (items.length === 0) return `${head} ${n > 1 ? 'aucune ne correspond' : 'elle ne correspond pas'} à ton annonce.`;
  if (n > 1) {
    const list = items.length === 1 ? items[0] : `${items.slice(0, -1).join(', ')} ni ${items[items.length - 1]}`;
    return `${head} aucune ne correspond ${list}.`;
  }
  return items.length === 1
    ? `${head} elle ne correspond pas ${items[0]}.`
    : `${head} elle ne correspond ni ${items.join(' ni ')}.`;
}
