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
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Doublon legacy de frame-ancestors 'none' (posé avec la CSP dans
          // le middleware) pour les navigateurs qui ignorent encore
          // frame-ancestors : même intention, deux mécanismes.
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
    ];
  },
};

export default nextConfig;
