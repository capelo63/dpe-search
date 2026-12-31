// Routes accessibles sans session. Le reste de l'app est protégé par
// défaut (préparation de l'ouverture à des utilisateurs tiers) — en
// particulier /shortlist/*, /historique et les routes /api/queries*,
// /api/candidates*, qui exigent toujours une session. /recherche (le parcours
// de questions) est public, cf. isPublicPath.
// `/` (landing publique) + pages légales/info : un visiteur déconnecté doit
// pouvoir les consulter sans être redirigé vers /login (seul l'envoi de la
// recherche, géré côté client par HomeHero, exige une session).
export const PUBLIC_PATHS = ['/', '/login', '/auth/callback', '/auth/confirm', '/logout', '/mentions-legales', '/confidentialite', '/cgu', '/conditions-utilisation', '/contact', '/comment-ca-marche', '/api/communes', '/api/contact', '/api/connexion', '/api/visiteur', '/robots.txt', '/sitemap.xml', '/manifest.webmanifest', '/opengraph-image'];

/** Sans configuration Supabase : refuser (true) les chemins non publics, sauf en développement local. */
export function shouldFailClosed(nodeEnv: string | undefined, pathname: string, search = ''): boolean {
  return nodeEnv !== 'development' && !isPublicPath(pathname, search);
}

export function isPublicPath(pathname: string, search = ''): boolean {
  // Le parcours /recherche (récap, questions, détails) est public : on peut y arriver depuis une
  // capture, un texte collé ou à la main sans compte. Seul le lancement (POST /api/queries, protégé)
  // exige une session. « Modifier la recherche » (?queryId=) charge une recherche enregistrée : session requise.
  if (pathname === '/recherche') return !new URLSearchParams(search).has('queryId');
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
