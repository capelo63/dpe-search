// En-têtes de sécurité de base (brief sécurité RLS, point 5).
//
// Content-Security-Policy n'est PAS ici : elle a besoin d'un nonce généré
// par requête pour autoriser les scripts inline que Next.js génère lui-même
// sans recourir à 'unsafe-inline' en script-src — next.config n'exécute son
// `headers()` qu'au build/démarrage, pas par requête. Elle est donc posée
// dans lib/supabase-middleware.ts (déjà exécuté à chaque requête pour la
// session), cf. ce fichier pour le détail des directives et pourquoi.
/** @type {import('next').NextConfig} */
const nextConfig = {
  // Dossier de build distinct pour le serveur de test des résultats (Playwright) :
  // plusieurs `next dev` ne doivent pas partager le même .next.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Ancienne adresse des CGU (page provisoire) : redirection permanente vers /cgu.
  async redirects() {
    return [{ source: '/conditions-utilisation', destination: '/cgu', permanent: true }];
  },
  async headers() {
    return [
      {
        // Moteur OCR auto-hébergé (worker, cœur WebAssembly, données de langue) :
        // versionné par dossier (/ocr/v1/), donc cache long et immuable. Le
        // worker reçoit sa propre CSP (il ne passe pas par le middleware) :
        // même origine uniquement, WebAssembly autorisé, rien d'autre.
        source: '/ocr/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          {
            key: 'Content-Security-Policy',
            value: "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'",
          },
        ],
      },
      // Routes d'authentification, API et zones privées : jamais indexées, quel que soit le drapeau (les pages
      // ont aussi leur balise robots ; cet en-tête couvre les routes et redirections, qui n'en ont pas).
      ...['/api', '/auth', '/logout', '/login', '/historique', '/biens', '/shortlist', '/recherche'].map((base) => ({
        source: `${base}/:path*`,
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      })),
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Doublon legacy de frame-ancestors 'none' (posé avec la CSP dans
          // le middleware) pour les navigateurs qui ignorent encore
          // frame-ancestors : même intention, deux mécanismes.
          { key: 'X-Frame-Options', value: 'DENY' },
          // HTTPS obligatoire pendant un an, sous-domaines compris (sans « preload »). Ignoré en HTTP local.
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
          // L'app n'utilise ni caméra, ni micro, ni géolocalisation, ni paiement, ni USB (la capture d'annonce passe par
          // un simple <input type="file"> et un traitement local, les cartes n'affichent que des tuiles) : tout est désactivé.
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
