/**
 * Éléments variables des pages légales (mentions légales, confidentialité, CGU), centralisés ici.
 *
 * Règle : une valeur `null` = INCONNUE / NON CONFIRMÉE. Les pages (components/legal/*) omettent alors le passage
 * qui en dépend, et jamais un crochet ou un « à confirmer » n'est affiché. Pour publier un passage, renseigner la
 * valeur ci-dessous (aucune autre modification du code n'est nécessaire).
 */
export const LEGAL = {
  // --- Connus ---
  siteHost: 'whereislebien.fr',
  siteName: 'Where is le bien ?',
  editeur: 'Cynthia Beausoleil, entrepreneur individuel (EI)',
  editeurNom: 'Cynthia Beausoleil',
  siren: '502 057 615',
  siret: '502 057 615 00036',
  ape: '74.10Z',
  adresse: '163 rue Édouard Maury, 94120 Fontenay-sous-Bois, France',
  contact: 'contact@whereislebien.fr',
  tva: 'TVA non applicable, art. 293 B du CGI',
  bdnbMillesime: '2026-02.b',
  supabaseRegion: 'Paris (France)',
  /** Conservation des messages du formulaire de contact, en mois après la dernière réponse. ⚠️ Valeur à confirmer par l'éditeur. */
  contactRetentionMonths: 12,

  // --- Inconnus : tant qu'ils sont `null`, les passages concernés ne sont pas affichés ---
  /** Date de « Dernière mise à jour » (ex. « 15 décembre 2026 »). */
  datePublication: null as string | null,
  /** Nom commercial confirmé (recherche d'antériorité INPI). */
  nomCommercial: null as string | null,
  /** Médiateur de la consommation { nom, coordonnees }. */
  mediateur: null as { nom: string; coordonnees: string } | null,
  /** Quota mensuel de recherches mis en place (mention « compter ton quota mensuel » dans la politique de confidentialité). */
  quotaMensuel: true,
  /** Vérification anti-robots (Cloudflare Turnstile) en place à la connexion : vraie seulement si la clé de site est configurée (docs/captcha.md). */
  antiRobots: (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '') !== '',
  /** Suppression automatique des comptes inactifs (24 mois, après préavis par e-mail) réellement en place. */
  suppressionInactivite: false,
  /** Offre payante lancée : active la partie « Offres », les données de paiement, Stripe, les factures. */
  offrePayante: false,
} as const;

/** Mention de sources (pied de page de toutes les pages du groupe principal, donc aussi les résultats). */
export const SOURCES_NOTICE = `Données : ADEME (base des DPE), Base de Données Nationale des Bâtiments (BDNB) - Millésime ${LEGAL.bdnbMillesime} - CSTB, La Poste, Base officielle des codes postaux (Licence Ouverte 2.0), © IGN (fond de carte).`;

/** Texte du lien d'acceptation (connexion / création de compte). */
export const ACCEPT_NOTICE = {
  before: 'En continuant, tu acceptes les ',
  cgu: 'CGU',
  middle: ' et la ',
  privacy: 'politique de confidentialité',
  after: '.',
} as const;
