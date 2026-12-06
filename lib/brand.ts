// Source unique du nom de marque, de son logo, de son domaine et de son
// sous-titre. Un futur rebrand se résume à modifier ces constantes —
// utilisées partout où la marque apparaît : header (components/ui/Logo.tsx),
// <title>/metadata/metadataBase (app/layout.tsx), pied de page et export de
// l'historique (app/(app)/historique/page.tsx). Les textes éditoriaux sont
// dans lib/copy.ts.

// Logo texte : « where is » et « ? » en encre, « le bien » en accent. Espace
// insécable avant « ? » pour qu'il ne passe jamais seul à la ligne.
export const BRAND_LOGO_PARTS = {
  before: 'where is ',
  accent: 'le bien',
  after: ' ?',
} as const;

// Nom affiché dans le texte courant (pied de page, titres) : « Where is le bien ? ».
export const BRAND_NAME =
  BRAND_LOGO_PARTS.before.charAt(0).toUpperCase() +
  BRAND_LOGO_PARTS.before.slice(1) +
  BRAND_LOGO_PARTS.accent +
  BRAND_LOGO_PARTS.after;

export const BRAND_DOMAIN = 'whereislebien.fr';
export const BRAND_URL = `https://${BRAND_DOMAIN}`;

export const BRAND_SUBTITLE =
  "Retrouve les adresses probables d'une annonce immobilière à partir de son diagnostic énergétique.";
