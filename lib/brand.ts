// Source unique du nom de marque et de son sous-titre. Un futur rebrand
// (le nom marchand a déjà changé une fois, dpe-search -> Ouestcebien) se
// résume à modifier ces constantes — utilisées partout où la marque
// apparaît : header (components/ui/Logo.tsx), <title>/metadata
// (app/layout.tsx), pied de page et export de l'historique
// (app/(app)/historique/page.tsx).
export const BRAND_NAME = 'ouestcebien';

// Portion finale de BRAND_NAME affichée en couleur accent dans le logo
// texte, suivie d'un "?" lui aussi en accent (cf. components/ui/Logo.tsx).
// Doit être un suffixe de BRAND_NAME.
export const BRAND_ACCENT_SUFFIX = 'cebien';

export const BRAND_SUBTITLE =
  "Retrouve l'adresse d'une annonce immobilière à partir de son diagnostic énergétique.";
