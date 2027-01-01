// Source unique des textes éditoriaux (ton « Where is le bien ? »). Le nom et
// le logo restent dans lib/brand.ts. Changer le ton ou le nom plus tard =
// éditer ce fichier, aucun de ces textes n'est en dur dans un composant.
//
// Règle de fond : on ne promet jamais « l'adresse exacte » — le produit
// propose des adresses probables.

import { BIG_CITIES, bigCityOf } from './arrondissements';
import { formatRenouvellement, premierDuMoisSuivant } from './quota-format';

export const COPY = {
  // Adresse e-mail temporaire (lib/domaines-jetables.ts) : connexion et lancement d'une recherche.
  adresseNonAcceptee: 'Les adresses e-mail temporaires ne sont pas acceptées. Utilise une adresse durable : ta boîte habituelle ou un service de redirection convient.',

  // Quotas : recherches gratuites du mois civil (Europe/Paris) et affinages (lib/limites.ts, docs/quotas.md).
  /** En-tête sur petit écran. */
  entete: { menu: 'Menu' },
  /** « Mes biens » : les adresses gardées, toutes recherches confondues. */
  biens: {
    titre: 'Mes biens',
    nombre: (n: number) => `${n} adresse${n !== 1 ? 's' : ''} gardée${n !== 1 ? 's' : ''}`,
    videTitre: 'Aucune adresse gardée pour l\'instant',
    videTexte: 'Dans les résultats d\'une recherche, clique sur « Garder » : l\'adresse apparaîtra ici.',
    recherche: (date: string) => `Recherche du ${date}`,
    immeuble: 'Immeuble',
  },
  /** « Mes recherches » : ligne de comptes d'une recherche, par adresse. */
  historique: {
    adresses: (n: number) => `${n} adresse${n !== 1 ? 's' : ''}`,
    statut: {
      a_verifier: (n: number) => `${n} à vérifier`,
      visite: (n: number) => `${n} à visiter`,
      confirme: (n: number) => `${n} gardée${n > 1 ? 's' : ''}`,
      ecarte: (n: number) => `${n} écartée${n > 1 ? 's' : ''}`,
    },
  },
  quota: {
    restantes: (n: number) => `Il te reste ${n} recherche${n > 1 ? 's' : ''} gratuite${n > 1 ? 's' : ''} ce mois-ci.`,
    // Date de retour : 1er du mois suivant, mois civil de Paris (fournie par la base ; repli d'affichage si elle manque).
    epuisees: (limite: number, renouvellement: string | null) =>
      `Tu as utilisé tes ${limite} recherches gratuites de ce mois-ci. Elles reviennent le ${formatRenouvellement(renouvellement ?? premierDuMoisSuivant())}.`,
    modificationsPossibles: 'Tu peux toujours modifier gratuitement une recherche déjà décomptée ce mois-ci.',
    recapUtilise: (n: number) =>
      `Cette recherche utilisera 1 de tes ${n} recherches gratuites restantes. Elle n'est décomptée que si on trouve au moins une adresse.`,
    modificationGratuite: (n: number) =>
      `Cette modification ne compte pas comme une nouvelle recherche (${n} modification${n > 1 ? 's' : ''} gratuite${n > 1 ? 's' : ''} restante${n > 1 ? 's' : ''} sur cette recherche).`,
    voirMesRecherches: 'Voir mes recherches',
    recapDerniere: "C'est ta dernière recherche gratuite ce mois-ci.",
    sansResultat: "Aucun résultat, cette recherche n'est pas décomptée.",
    affinerRestants: (n: number) => `Affiner avec les données du bâtiment (${n} restant${n > 1 ? 's' : ''} sur cette recherche)`,
    affinagesEpuises: (limite: number) => `Tu as utilisé les ${limite} affinages de cette recherche.`,
    tropRapide: (secondes: number) => {
      const minutes = Math.max(1, Math.ceil(secondes / 60));
      return `Beaucoup d'affinages en peu de temps. Réessaie dans ${minutes} minute${minutes > 1 ? 's' : ''}.`;
    },
    plafondGlobal: (renouvellement: string | null) =>
      `L'affinage est indisponible jusqu'au ${formatRenouvellement(renouvellement)} (forte demande). Les résultats restent disponibles avec les données ADEME.`,
    rechercheTropRapide: (secondes: number) => {
      const s = Math.max(1, Math.ceil(secondes));
      return `Trop de recherches en peu de temps. Réessaie dans ${s} seconde${s > 1 ? 's' : ''}.`;
    },
  },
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
      'Dépose une capture du diagnostic énergétique, vérifie les valeurs lues, et vois les logements qui correspondent, sur une carte.',
    // Couverture (page « Comment ça marche »).
    couverture: "Couverture actuelle : France hexagonale. L'outre-mer est en cours de test.",
    // Affirmation vérifiable : aucune régie ni traceur, aucune recherche cédée à un tiers. À relire avant d'ajouter un service.
    sansPublicite: 'Ni publicité ni revente de tes recherches.',
    // « Comment ça marche » (accueil).
    steps: [
      "Tu déposes une capture du diagnostic énergétique de l'annonce.",
      'On lit les valeurs et on cherche dans les bases publiques.',
      'Tu vois les adresses probables, classées par fiabilité.',
    ],
  },

  // Annonces de l'essai sans compte : affichées seulement quand il est ouvert (lib/essai-sans-compte.ts).
  essai: {
    accueil: "Essaie sans compte : une recherche par jour et par connexion, qui n'est pas enregistrée.",
    encart: "Tu peux d'abord essayer sans compte, avec une recherche par jour.",
    commentCaMarche: (adresses: number) =>
      `Sans compte, tu peux essayer une recherche par jour et par connexion : ${adresses} adresses au plus. Ta recherche n'est pas enregistrée.`,
  },

  // Import par capture d'écran (lecture OCR dans le navigateur, cf. docs/import-capture.md).
  capture: {
    dropTitle: 'Colle ou dépose la capture du diagnostic',
    zoneLabel: 'Zone de collage de la capture',
    zoneText: 'Clique ici, puis colle ta capture (Ctrl+V / ⌘V)',
    zoneFileLink: 'ou choisis un fichier',
    zoneMobileButton: 'Choisir une photo ou une capture',
    privacy: "L'image est lue sur ton appareil : elle n'est jamais envoyée ni enregistrée. Seuls des noms de communes lus (du texte) sont envoyés pour vérifier un code postal.",
    loading: "Chargement de l'image…",
    reading: 'Lecture de la capture…',
    verifying: 'Vérification des valeurs…',
    change: "Changer d'image",
    noClipboardImage: "Aucune image dans le presse-papiers. Copie d'abord ta capture.",
    thumbAlt: 'Ta capture, affichée sur cet appareil seulement',
    // Annonces vocales (aria-live).
    liveReceived: 'Image reçue.',
    liveReading: 'Analyse en cours.',
    liveDone: 'Analyse terminée.',
    liveError: "L'analyse n'a pas abouti.",
    liveCancelled: 'Image retirée.',
    manualLink: 'Je saisis les valeurs moi-même',
    errorProtected:
      'Ton navigateur empêche de lire l’image (protection contre l’empreinte numérique). Saisis les valeurs à la main, ou dépose la capture dans un autre navigateur.',
    errorFormat: 'Ce fichier n’est pas une image JPEG, PNG ou WebP.',
    errorSize: 'Cette image est trop lourde (15 Mo maximum).',
    errorRead: "La lecture de la capture n'a pas abouti. Tu peux refaire une capture ou saisir les infos à la main.",
    errorTimeout: 'La lecture prend trop de temps. Tu peux refaire une capture plus petite ou saisir les infos à la main.',
    noFigures:
      'Je ne trouve pas de diagnostic énergétique sur cette image. Ouvre la fenêtre "Performance énergétique" de l\'annonce (sur SeLoger et Figaro Immobilier, ouvre le détail chiffré, pas seulement les lettres) et recommence.',
    redo: 'Refaire une capture',
    manual: 'Saisir à la main',
    helpToggle: 'Comment faire ?',
    help:
      'Sur l\'annonce, clique sur l\'étiquette du DPE pour ouvrir la fenêtre "Performance énergétique". Fais une capture de cette fenêtre (Windows : Win+Maj+S, Mac : Maj+⌘+4, téléphone : captures d\'écran), puis colle-la ici.',
    helpPortalsTitle: 'Selon le site de l\'annonce :',
    helpPortals: [
      { site: "Bien'ici", steps: 'fais défiler jusqu\'à « Diagnostic de performance énergétique » : l\'étiquette chiffrée est visible directement. Capture-la.' },
      { site: 'SeLoger', steps: 'dans la section « Performance énergétique », clique sur « Voir plus » pour ouvrir le détail chiffré, puis capture cette fenêtre.' },
      { site: 'Figaro Immobilier', steps: 'dans la section « Bilan énergie de l\'appartement », clique sur « Voir en détails le bilan énergie », puis capture la fenêtre.' },
    ],
    recapTitle: 'On a lu ça sur ta capture,',
    recapTitleHighlight: "c'est bon",
    recapIntro: "Vérifie chaque valeur : tu peux la corriger. Ton image reste dans ton navigateur, et rien n'est enregistré avant ton accord.",
    ok: "C'est bon",
    badgeRead: 'lu',
    badgeCheck: 'à vérifier',
    badgeUnread: 'non lu',
    badgeEdited: 'modifié',
    missingFiguresBoth: "Je n'ai pas pu lire la consommation ni les émissions de GES sur ta capture : saisis-les ci-dessous (elles figurent dans la fenêtre « Performance énergétique » de l'annonce).",
    missingFiguresConso: "Je n'ai pas pu lire la consommation sur ta capture : saisis-la ci-dessous (elle figure dans la fenêtre « Performance énergétique » de l'annonce).",
    missingFiguresGes: "Je n'ai pas pu lire les émissions de GES sur ta capture : saisis-les ci-dessous (elles figurent dans la fenêtre « Performance énergétique » de l'annonce).",
    doubtfulFigure: (lues: number[]) => `Lecture incertaine (${lues.map((n) => String(n).replace('.', ',')).join(' ou ')}) : vérifie la valeur sur l'annonce, ou saisis-la.`,
    unreadHint: 'non lu — on te le demandera ensuite',
    lieuLabel: 'Lieu',
    typeBienLabel: 'Type de bien',
    typeBienNone: '—',
    checkHelp: (fields: string[]) =>
      `« à vérifier » : ${fields.join(', ')}. ${fields.length > 1 ? 'Valeurs déduites' : 'Valeur déduite'} de la position des chiffres sur la capture, sans unité clairement lue. Compare-${fields.length > 1 ? 'les' : 'la'} avec l'annonce avant de continuer.`,
    // Deux arrondissements cités (ou plus) : le bandeau le dit au lieu de « valeur déduite de la position des chiffres ».
    ambiguousArrondissement: (cites: number[]) => {
      const ord = (n: number) => (n === 1 ? '1er' : `${n}e`);
      const list = cites.map(ord);
      const enumerated = list.length > 1 ? `${list.slice(0, -1).join(', ')} et ${list[list.length - 1]}` : list[0];
      return `La page cite ${cites.length === 2 ? 'deux' : 'plusieurs'} arrondissements (${enumerated}) : choisis le bon.`;
    },
    energieFinaleLabel: 'Énergie finale totale annuelle',
    energieFinaleExample: 'kWh/an (ex. 7 415, le total du logement, pas par m²)',
    // Un seul champ « étages de l'immeuble » (ancien « niveaux max » et « niveaux au total » réunis).
    nbNiveauxLabel: "Nombre d'étages de l'immeuble",
    nbNiveauxExample: "Si l'annonce dit 3e étage sur 4, mets 4",
    nbNiveauxDetailLabel: "Nombre d'étages de l'immeuble (facultatif)",
    nbNiveauxHelp: "Si l'annonce dit 3e étage sur 4, mets 4",
    energieFinaleDetailLabel: 'Énergie finale totale annuelle, en kWh/an (facultatif)',
    fieldLabels: {
      consoKwh: 'Consommation',
      gesKg: 'Émissions GES',
      surface: 'Surface',
      etage: 'Étage',
      anneeConstruction: 'Année de construction',
      dateDpe: 'Date du DPE',
      arrondissement: 'Arrondissement',
      codePostal: 'Lieu',
      typeBien: 'Type de bien',
      energieFinaleKwh: 'Énergie finale totale annuelle',
      nbNiveaux: "Nombre d'étages de l'immeuble",
    },
    refineTitle: 'Pour affiner (facultatif)',
    refineHint: "Non lus sur la capture. Remplis ce que tu sais : plus il y a de critères, plus les adresses sont départagées.",
    previewAlt: 'Aperçu local de ta capture (reste sur cet appareil)',
  },

  // Page de confirmation du lien de connexion (/auth/confirm) : rien n'est validé avant le clic.
  confirm: {
    title: 'Confirme ta connexion',
    intro: 'Un clic suffit pour te connecter. Ce lien fonctionne dans n’importe quel navigateur.',
    button: 'Me connecter',
    expiredTitle: 'Ce lien ne fonctionne plus',
    expired: 'Il a expiré ou a déjà été utilisé. Tes critères de recherche sont conservés : redemande un lien.',
    invalid: 'Ce lien n’est pas valide. Redemande un lien.',
    retry: 'Recevoir un nouveau lien',
  },

  // Reprise après connexion (cf. docs/ui-notes.md).
  reprise: {
    titleBefore: 'Te voilà ',
    titleHighlight: 'connecté',
    titleAfter: ' !',
    subtitle: 'On reprend ta recherche là où tu l’avais laissée.',
    recapLabel: 'Ta recherche',
    progressLabel: 'Reprise de ta recherche…',
    liveStart: 'Te voilà connecté. Reprise de ta recherche en cours.',
    failed: 'La recherche n’a pas pu être relancée. Tes réponses sont conservées : tu peux la relancer.',
    retry: 'Relancer la recherche',
    // Bandeau au premier affichage des résultats après connexion (rien sur les quotas).
    welcome: 'Bienvenue sur Where is le bien ? Ta recherche est enregistrée dans ton espace.',
    dismiss: 'Fermer le message',
    // Connexion sans recherche en attente : retour à l'accueil.
    homeConnected: 'Te voilà connecté !',
  },

  results: {
    // Légende de la carte (components/CarteLegende.tsx) : décrit les styles réels des
    // marqueurs (components/CarteCandidats.tsx), pas des niveaux de probabilité.
    mapLegend: {
      toggle: 'Légende de la carte',
      rank: 'Le numéro est le rang dans la liste',
      top: 'Plus gros et en couleur : adresse la mieux classée',
      exact: 'Trait plein : adresse avec numéro, position précise',
      approx: 'Pointillés et halo : adresse sans numéro, position approximative (milieu de la rue)',
    },
    // Un seul titre dans tous les cas (en anglais : lang="en" côté page).
    title: 'Le bien is in the quartier !',
    // Tous les candidats sont « Peu probable » : titre en français, sans « probables ».
    notFoundTitle: "On n'a pas trouvé le bien.",
    // Annonces dont la date ou la surface saisie ne correspond à aucun
    // logement : dit avant d'afficher d'éventuels candidats « Peu probable ».
    consoRecalculee: (base: string, saisie: string) =>
      `Consommation recalculée : la base indique ${base}. Avec le calcul en vigueur à une autre date, ton annonce peut afficher ${saisie}.`,
    degradedPortee: "Le type de DPE (logement ou immeuble entier) n'a pas pu être enregistré pour cette recherche : un DPE d'immeuble peut apparaître avec une surface sans rapport.",
    immeubleBadge: "DPE d'immeuble",
    immeubleHelp: "Ce diagnostic concerne l'immeuble entier : il ne dit pas quel appartement est le bon.",
    degradedNiveaux: "Le nombre de niveaux de l'immeuble n'a pas pu être pris en compte pour cette recherche : ce critère n'est pas vérifié.",
    degradedEnergie: "L'énergie finale n'a pas pu être prise en compte pour cette recherche : ce critère n'est pas vérifié.",
    noDateMatch: "Aucun DPE de cette date n'est dans la base ADEME.",
    relaunchWithoutDate: 'Relancer sans la date',
    noSurfaceMatch: 'Aucun logement ne correspond à cette surface (±2 %).',
    // Transparence : « Très probable » confirmé sur la surface seule (le niveau et le classement ne changent pas).
    surfaceOnly: 'Confirmé sur la surface seule',
    surfaceOnlyOthers: (n: number) =>
      `${n} ${n > 1 ? 'autres adresses ont' : 'autre adresse a'} les mêmes consommation et GES avec une surface à moins de 8 %`,
    surfaceOnlyOthersLink: 'Voir les « Possible »',
    confirmAdvice: {
      defaut: "Pour confirmer, ajoute l'année de construction ou la date du DPE (souvent dans l'annonce ou dans le PDF du DPE)",
      // Année déjà saisie mais le DPE ne donne qu'une période : elle ne peut pas être vérifiée.
      periode: "L'année ne peut pas être vérifiée car ce DPE ne donne qu'une période ; la date du DPE (dans l'annonce ou le PDF) permet de confirmer.",
      // Année déjà saisie, non vérifiée pour une autre raison : il ne manque que la date.
      date: "Pour confirmer, ajoute la date du DPE (souvent dans l'annonce ou dans le PDF du DPE)",
    },
    surfaceNearHelp:
      "L'annonce donne souvent la surface Carrez et le DPE la surface habitable, parfois plus grande de plusieurs pour cent.",
    // Plusieurs adresses « Possible » (2 ou 3) et aucune surface saisie : seule la surface les départagerait.
    addSurfaceToTell: 'Ajoute la surface pour départager.',
    editSearch: 'Modifier la recherche',
    // Au moins une adresse a une surface « proche » (2 à 8 %) : on nomme la plus proche.
    noSurfaceMatchBest: (surface: string) => `Aucun logement ne correspond exactement à cette surface (±2 %). Sur la meilleure adresse : ${surface} m² dans le DPE.`,
    unlikelyOnly: 'Les adresses ci-dessous sont peu probables : un critère saisi ne correspond pas.',
    // Données bâtiment (BDNB) indisponibles pour certains candidats (timeout,
    // bâtiment non apparié…) : les critères concernés restent « non vérifiés ».
    // Données du bâtiment (BDNB) : jamais chargées automatiquement, seulement sur clic.
    refineButton: 'Affiner avec les données du bâtiment',
    // Aucun candidat n'a de position valide : phrase à la place de la carte vide.
    mapUnavailable: "La carte ne peut pas placer ces adresses pour l'instant.",
    refineLoading: 'Récupération des données du bâtiment…',
    refineDone: 'Classement affiné avec les données du bâtiment.',
    // « aucun de tes critères n'en dépend » n'est vrai que si aucun critère saisi ne dépend de la BDNB (sinon il a pu être confirmé grâce à elle).
    refineDoneUnchanged: (criteriaDependOnBdnb: boolean) =>
      criteriaDependOnBdnb
        ? "Données du bâtiment ajoutées. Le classement n'a pas changé."
        : "Données du bâtiment ajoutées. Le classement n'a pas changé : aucun de tes critères n'en dépend.",
    // Le pronom s'accorde : « applique-la » (un seul critère féminin), « applique-le » (un seul masculin), « applique-les » (plusieurs).
    refineCriterion: {
      annee: { text: "l'année", feminine: true },
      niveaux: { text: 'le nombre de niveaux', feminine: false },
      lots: { text: 'le nombre de lots', feminine: false },
    } as Record<'annee' | 'niveaux' | 'lots', { text: string; feminine: boolean }>,
    refineCriteria: (items: string[], singleFeminine: boolean) =>
      `Tu as indiqué ${items.join(', ').replace(/, ([^,]*)$/, ' et $1')} : applique-${items.length > 1 ? 'les' : singleFeminine ? 'la' : 'le'} pour affiner.`,
    buildingError: 'Données du bâtiment indisponibles, réessaie.',
    buildingRateLimited: 'Trop de demandes aux données du bâtiment en ce moment : réessaie dans une minute.',
    buildingReused: 'Reprises de ta recherche précédente',
    viewBuilding: 'Voir le bâtiment',
    viewBuildingLoading: 'Chargement…',
    // Réponse authentique de la BDNB : aucun bâtiment pour cette adresse (définitif, rien à réessayer). À ne pas confondre avec `buildingError` (panne temporaire).
    buildingAbsent: 'Pas de données de bâtiment pour cette adresse.',
    // Plafond de lignes lues atteint : la liste est incomplète, on le dit et on propose de restreindre la recherche.
    truncated: (total: number) =>
      `Cette recherche correspond à ${total.toLocaleString('fr-FR')} diagnostics : seuls les premiers ont été lus, la liste est incomplète. Ajoute le GES, la surface ou un code postal pour la restreindre.`,
    // Étage : jamais une contradiction (l'étage du DPE est souvent 0 par défaut ou peu fiable).
    etageNotEntered: 'Étage non renseigné',
    etageAbsentDpe: 'Étage absent du DPE',
    etageNonComparableImmeuble: "Étage : non comparable (DPE d'immeuble)",
    etageNonComparableZero: 'Étage : non comparable (0 dans le DPE, valeur fréquente par défaut)',
    etageGroundBoth: 'Rez-de-chaussée dans l\'annonce et le DPE (valeur fréquente par défaut)',
    etageConfirmed: (label: string) => `${label} confirmé`,
    etageDifferent: (annonce: number, dpe: number) => `Étage : ${annonce} dans l'annonce, ${dpe} dans le DPE, souvent peu fiable`,
    buildingNoNumber: 'Numéro non précisé : bâtiment non identifiable.',
    diagnostics: (n: number) => `${n} diagnostics`,
    // Plus d'adresses trouvées que la limite : seules les meilleures sont gardées.
    repere: (rang: number, adresse: string) => `Repère ${rang} : ${adresse}`,
    bestAddresses: (shown: number, total: number) => `${shown} meilleures adresses sur ${total}`,
    // Valeurs du DPE : seulement celles qui diffèrent de la valeur saisie.
    inDpe: (conso: string | null, ges: string | null, energieFinale: string | null = null) =>
      [conso ? `${conso} kWh/m²/an` : null, ges ? `${ges} kg CO₂/m²/an` : null, energieFinale ? `${energieFinale} kWh/an d'énergie finale` : null]
        .filter(Boolean)
        .join(' · ') + ' dans le DPE',
    // Trop d'adresses au meilleur niveau : titre neutre + bandeau (règle d'unicité).
    possibleTitle: (n: number) => `${n} adresses possibles`,
    // `missing` : seulement les champs NON renseignés, dans l'ordre surface, arrondissement, date du DPE, année, étage.
    tooMany: (n: number, missing: string[] = []) =>
      `${n} adresses correspondent à tes critères.` +
      (missing.length
        ? ` Ajoute ${missing.length > 1 ? `${missing.slice(0, -1).join(', ')} ou ${missing[missing.length - 1]}` : missing[0]} pour les départager.`
        : ''),
    // Adresse du DPE sans numéro de voie.
    copyAddress: "Copier l'adresse",
    addressCopied: 'Adresse copiée',
    addressNotCopied: (adresse: string) => `Copie impossible. Adresse : ${adresse}`,
    noNumberSuffix: '(numéro non précisé)',
    noNumberHelp:
      'Le diagnostic ne précise pas le numéro. Cherche les résidences de cette rue ou ajoute l\'étage et l\'année.',
    approxPosition: 'Position approximative (numéro non précisé)',
    noMapPosition: 'Position non disponible sur la carte',
    confirmed: 'Confirmé',
    contradicted: 'Contredit',
    unverified: 'Non vérifié',
  },

  // Décompte affiché sous le titre des résultats : l'adjectif suit le NIVEAU des adresses comptées
  // (jamais « probables » pour des adresses d'un autre niveau). Accord singulier / pluriel.
  levelAdjective: {
    tres_probable: { one: 'très probable', many: 'très probables' },
    possible: { one: 'possible', many: 'possibles' },
    peu_probable: { one: 'peu probable', many: 'peu probables' },
  },

  // Parcours de saisie : type de bien, lieu (code postal ou commune).
  typeBien: {
    titleBefore: 'Tu cherches une ',
    titleHighlight: 'maison',
    titleMiddle: ' ou un ',
    titleHighlight2: 'appartement',
    titleAfter: ' ?',
    help: 'On ne cherche que dans ce type de bien : ça écarte beaucoup de fausses pistes.',
    maison: 'Une maison',
    appartement: 'Un appartement',
    peuImporte: 'Peu importe',
    chip: { maison: 'Maison', appartement: 'Appartement' },
  },
  lieu: {
    titleBefore: 'Où est ',
    titleHighlight: 'le bien',
    titleAfter: ' ?',
    help: 'Un code postal ou une commune. Tu peux en ajouter jusqu\'à 5.',
    label: 'Code postal ou commune',
    placeholder: 'ex. 13004, Lyon, Saint-Étienne',
    wholeCity: (city: string) => `Toute la ville · ${city}`,
    wholeCityChip: (city: string) => `Toute la ville : ${city}`,
    wholeCityHint: 'Pour choisir des codes postaux précis, retire « Toute la ville ».',
    limit: 'Cinq codes postaux au plus. Retire-en un pour en ajouter un autre.',
    none: 'Aucune commune trouvée. Essaie avec un code postal.',
    remove: (label: string) => `Retirer ${label}`,
    suggestionsLabel: 'Suggestions',
    unavailable: 'Les suggestions ne répondent pas. Tape le code postal en entier (5 chiffres) puis valide.',
    addCode: (cp: string) => `Utiliser le code postal ${cp}`,
    // Ancien nom de l'étape et titre de la page d'édition.
    editLegend: 'Où est le bien ?',
  },

  // Outre-mer (971 à 976, 98x) : couverture non validée, cf. lib/outre-mer.ts.
  outreMer: {
    encart:
      "Bien situé en outre-mer : la couverture n'est pas encore validée. Les DPE y sont peu nombreux, la carte peut ne pas placer les adresses et les informations du bâtiment (année, étages) ne sont pas disponibles. Si rien n'est trouvé, ça ne veut pas dire que le bien n'existe pas.",
    affinageIndisponible: "Les données du bâtiment ne sont pas disponibles pour ce territoire : on ne peut pas affiner avec elles.",
    aucunResultat: "En outre-mer, les DPE publiés sont encore peu nombreux : l'absence de résultat ne signifie pas que le bien n'existe pas.",
  },

  visiteur: {
    bandeau: 'Tu cherches sans compte : rien n\'est enregistré.',
    bandeauAide: 'Si tu quittes ou recharges la page, ces résultats disparaissent. Avec un compte gratuit, la recherche est relancée et gardée.',
    creerCompte: 'Créer un compte',
    apresRecherche: 'Pour lancer une autre recherche, crée un compte gratuit.',
    // Refus pour la journée : mêmes textes à l'écran et dans les réponses de la route.
    refus: {
      recherche: "La recherche sans compte d'aujourd'hui a déjà été utilisée depuis cette connexion. Crée un compte pour en lancer une autre.",
      essais: "Trop d'essais aujourd'hui sans compte. Crée un compte pour continuer.",
      plafond: 'La recherche sans compte a atteint sa limite du jour. Crée un compte pour chercher.',
    },
    enCours: 'Vérification en cours…',
    verificationEchec: 'La vérification n\'a pas abouti.',
    reessayer: 'Réessayer',
  },
  empty: {
    title: 'Le bien reste introuvable.',
    text: 'Aucune adresse ne correspond à ces critères. Voici les explications possibles.',
    recent: (date: string | null) =>
      date
        ? `Le diagnostic est trop récent : la base publique des DPE s'arrête au ${date}.`
        : "Le diagnostic est trop récent : il n'est pas encore publié dans la base des DPE.",
    type: 'Le bien est enregistré sous un autre type : une maison peut figurer comme appartement ou comme immeuble.',
    chiffres: "L'annonce affiche d'autres chiffres : vérifie la consommation, les émissions, la surface et le code postal.",
    elargir: 'Chercher dans tous les types',
    elargirEnCours: 'Recherche en cours…',
    elargie: 'Recherche élargie à tous les types de bien.',
    elargieModifier:
      'Recherche élargie depuis « maison » : tous les types de bien, les immeubles étant filtrés sur leur surface totale. Choisis « Peu importe » pour ne plus les filtrer.',
  },


  login: {
    // Vérification anti-robots (Cloudflare Turnstile) : docs/captcha.md.
    captchaVerifying: 'Vérification en cours…',
    captchaFailed: "La vérification n'a pas pu se faire. Désactive ton bloqueur de contenu ou réessaie.",
    captchaRetry: 'Réessayer',
    rateLimited: 'Patiente une minute avant de redemander un lien.',
    sendFailed: 'Impossible d’envoyer le lien pour le moment. Réessaie dans un instant.',
    // Lien ouvert dans un autre navigateur que celui de la demande (cookie PKCE absent).
    otherBrowser: 'Ce lien n’a pas pu être utilisé (déjà ouvert ou expiré). Redemande un lien : il fonctionne dans n’importe quel navigateur.',
    // Texte à placer dans le modèle d'e-mail Supabase, à côté du code (cf. docs/auth-setup.md).
    emailCodeHint: "Saisis-le dans l'onglet où tu as lancé ta recherche.",
    // Phrase à placer dans le modèle d'e-mail, à côté du bouton et du code.
    emailChoiceHint: 'Utilise le bouton OU le code : une fois l’un utilisé, l’autre ne marche plus.',
    // Interrupteur désactivé : pas de code, on renvoie vers une nouvelle demande dans ce navigateur.
    otherBrowserNoCode: 'Ce lien n’a pas pu être utilisé (déjà ouvert ou expiré). Redemande un lien : il fonctionne dans n’importe quel navigateur.',
    sentNoCode: 'On t’a envoyé un e-mail. Clique sur le bouton qu’il contient (dans n’importe quel navigateur). Pense aux spams.',
    codeInvalid: 'Ce code n’est pas valide ou a expiré. Redemande un lien.',
    sent: 'On t’a envoyé un e-mail. Clique sur le bouton qu’il contient (dans n’importe quel navigateur) ou saisis ci-dessous, dans cet onglet, le code à 6 chiffres. Utilise le bouton OU le code : une fois l’un utilisé, l’autre ne marche plus. Pense aux spams.',
    codeLabel: 'Code reçu par e-mail',
    codeButton: 'Me connecter avec le code',
    codeVerifying: 'Vérification…',
    resend: 'Recevoir un nouveau lien',
  },

  // Pages d'erreur (app/not-found.tsx, app/error.tsx, app/global-error.tsx). Jamais le détail technique de l'erreur.
  errors: {
    notFoundCode: '404',
    notFoundTitle: 'Cette page est introuvable',
    notFoundText: "Le lien est peut-être incorrect, ou la page n'existe plus.",
    serverCode: 'Oups',
    serverTitle: 'Un souci de notre côté',
    serverText: "Quelque chose s'est mal passé. Réessaie dans un instant ; si ça continue, reviens un peu plus tard.",
    retry: 'Réessayer',
    home: "Retour à l'accueil",
  },

  // Page /contact (components/ContactForm.tsx, app/(app)/contact/page.tsx).
  contactForm: {
    title: 'Contact',
    intro: 'Une question, un problème, une demande liée à tes données ? Écris-nous.',
    emailLabel: 'Ton adresse e-mail',
    emailHint: 'Pour pouvoir te répondre.',
    subjectLabel: 'Sujet',
    messageLabel: 'Ton message',
    submit: 'Envoyer',
    sending: 'Envoi…',
    counter: (n: number, max: number) => `${n} / ${max} caractères`,
    errors: {
      emailEmpty: 'Indique ton adresse e-mail pour que nous puissions te répondre.',
      emailInvalid: 'Cette adresse e-mail ne semble pas valide.',
      messageEmpty: 'Écris ton message.',
      messageTooLong: 'Ton message est trop long.',
    },
    sent: 'Message envoyé. Réponse sous un mois pour toute demande liée à tes données.',
    // Échecs : le texte invite toujours à écrire à l'adresse de repli (affichée en lien à côté).
    failure: {
      too_fast: 'Envoi trop rapide : réessaie dans quelques secondes.',
      rate_limited: "Trop d'envois depuis cette adresse. Écris-nous directement à",
      daily_cap: "Le formulaire a atteint son plafond d'envois du jour. Écris-nous directement à",
      unavailable: 'Le formulaire est momentanément indisponible. Écris-nous directement à',
      send_failed: "Le message n'a pas pu être envoyé. Écris-nous directement à",
      network: "Le message n'a pas pu être envoyé (connexion). Écris-nous directement à",
    },
    fallbackLead: 'Tu préfères nous écrire directement ? Notre adresse :',
    privacyLead: 'Pour savoir comment sont traitées tes données :',
    privacyLink: 'politique de confidentialité',
  },

  // Pied de page (components/SiteFooter.tsx) et lien de retour des pages légales.
  // Erreurs de saisie du parcours /recherche, quand le schéma n'a pas de message propre (lib/erreurs-saisie.ts).
  saisie: {
    nombreTropLong: 'Ce texte est trop long : saisis seulement le nombre (par exemple 206).',
    nombre: 'Saisis un nombre (par exemple 206).',
    entier: 'Saisis un nombre entier, sans virgule.',
    minimum: (min: number, strict: boolean) => (strict ? `Saisis un nombre supérieur à ${min}.` : `Saisis un nombre d’au moins ${min}.`),
    maximum: (max: number) => `Saisis un nombre inférieur ou égal à ${max}.`,
    lien: 'Saisis un lien complet (il commence par https://) ou laisse le champ vide.',
    defaut: 'Vérifie la valeur saisie.',
  },
  // Réponse illisible ou réseau coupé : jamais le message technique du navigateur.
  reseau: 'La connexion a échoué. Vérifie ta connexion internet et réessaie.',
  footer: {
    howItWorks: 'Comment ça marche',
    legal: 'Mentions légales',
    privacy: 'Politique de confidentialité',
    terms: 'CGU',
    contact: 'Contact',
  },
  legalPlaceholder: {
    back: "← Retour à l'accueil",
  },

  // Titres (gabarit « %s — Where is le bien ? », app/layout.tsx) et descriptions par page. Jamais de donnée
  // personnelle (ni critères de recherche, ni e-mail) : ces textes sont publics.
  meta: {
    title: 'Where is le bien ? — retrouve les adresses probables d’une annonce',
    description:
      'Dépose la capture du diagnostic énergétique d’une annonce et retrouve les adresses probables du bien sur une carte. Pour la France hexagonale.',
    howItWorks: {
      title: 'Comment ça marche',
      description:
        'En 3 étapes : dépose la capture du diagnostic énergétique, vérifie les valeurs lues, puis découvre les adresses probables. France hexagonale.',
    },
    recherche: {
      title: 'Ta recherche',
      description: 'Vérifie les valeurs lues sur le diagnostic énergétique et complète les critères de ta recherche.',
    },
    results: {
      title: 'Résultats',
      description: 'Les adresses probables, classées par fiabilité, avec leur position sur la carte.',
    },
    login: {
      title: 'Connexion',
      description: 'Connecte-toi avec ton adresse e-mail : un lien (ou un code) te sera envoyé, sans mot de passe.',
    },
    biens: {
      title: 'Mes biens',
      description: 'Retrouve les adresses que tu as gardées.',
    },
    history: {
      title: 'Mes recherches',
      description: 'Retrouve tes recherches précédentes.',
    },
    legal: {
      title: 'Mentions légales',
      description: 'Mentions légales de Where is le bien ? : découvre qui édite le site, qui l’héberge et comment nous contacter pour toute question sur le service.',
    },
    privacy: {
      title: 'Politique de confidentialité',
      description: 'Politique de confidentialité de Where is le bien ? : quelles données sont traitées, pourquoi, combien de temps, et comment exercer tes droits.',
    },
    terms: {
      title: "Conditions générales d'utilisation",
      description: "Conditions générales d'utilisation de Where is le bien ? : ce que fait le service, ses limites et les règles à respecter quand tu l'utilises.",
    },
    contact: {
      title: 'Contact',
      description: 'Une question sur Where is le bien ?, un problème à signaler ou une demande sur tes données personnelles ? Écris-nous avec le formulaire.',
    },
  },
};

/**
 * Nom d'arrondissement affiché pour un code postal de Marseille, Paris ou Lyon
 * (13004 -> « Marseille 4e », 75001 -> « Paris 1er », 69003 -> « Lyon 3e »). `null` pour tout autre code : on
 * n'invente jamais de nom. Le 75116 est le 16e de Paris. Seuls les arrondissements existent comme données : pas de
 * noms de quartiers fins.
 */
export function districtLabel(codePostal: string): string | null {
  const big = bigCityOf(codePostal);
  if (!big) return null;
  const n = codePostal === '75116' ? 16 : Number(codePostal.slice(-2));
  return `${BIG_CITIES[big].name} ${n}${n === 1 ? 'er' : 'e'}`;
}

/** Part minimale d'adresses dans un même arrondissement pour l'afficher dans le sous-titre. */
export const DISTRICT_SHARE_MIN = 0.9;

/** « 1 adresse très probable », « 3 adresses possibles » : décompte accordé selon le niveau. */
export function levelCount(level: keyof typeof COPY.levelAdjective, n: number): string {
  const adj = COPY.levelAdjective[level];
  return `${n} adresse${n > 1 ? 's' : ''} ${n > 1 ? adj.many : adj.one}`;
}

/**
 * « Marseille 4e » si au moins 90 % des adresses données (celles du meilleur niveau AFFICHÉES) sont dans
 * le même arrondissement, sinon null. Valable aussi en mode « Tout Marseille ». Jamais dans le titre.
 */
export function dominantDistrict(postalCodes: string[]): string | null {
  if (postalCodes.length === 0) return null;
  const counts = new Map<string, number>();
  for (const cp of postalCodes) counts.set(cp, (counts.get(cp) ?? 0) + 1);
  const [code, n] = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0];
  return n / postalCodes.length >= DISTRICT_SHARE_MIN ? districtLabel(code) : null;
}

/**
 * Sous-titre par défaut : « Marseille 4e · 3 adresses très probables » (arrondissement seulement s'il
 * est dominant, cf. dominantDistrict) ; `postalCodes` = adresses du meilleur niveau affichées.
 */
export function resultsSubtitle(level: keyof typeof COPY.levelAdjective, postalCodes: string[]): string {
  const count = levelCount(level, postalCodes.length);
  const label = dominantDistrict(postalCodes);
  return label ? `${label} · ${count}` : count;
}

/** Les DPE actuels datent de juillet 2021 ou après (réforme du DPE). */
export const DPE_MIN_DATE = '2021-07-01';

/**
 * Avertissement (non bloquant) sur une date de DPE improbable : antérieure à
 * juillet 2021 ou dans le futur. `today` : AAAA-MM-JJ, injectable pour les tests.
 */
export function dpeDateWarning(iso: string, today: string = new Date().toISOString().slice(0, 10)): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  if (iso < DPE_MIN_DATE) return 'Cette date semble trop ancienne : les DPE actuels datent de juillet 2021 ou après.';
  if (iso > today) return 'Cette date est dans le futur : vérifie-la.';
  return null;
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
  niveauxTotal: "au nombre de niveaux de l'immeuble",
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
