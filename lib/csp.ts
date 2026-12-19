// CSP générée par requête (nonce) plutôt que statiquement dans next.config —
// nécessaire pour autoriser les scripts inline que Next.js génère lui-même
// (bootstrap/hydratation) sans recourir à 'unsafe-inline' (testé : sans
// nonce, le build de production bloque ces scripts et la page ne s'hydrate
// pas). `strict-dynamic` + 'self' en repli pour les navigateurs qui ne le
// supportent pas. Next.js propage automatiquement ce nonce à ses propres
// scripts dès lors que l'en-tête CSP (avec le nonce) est présent sur la
// réponse ET que la requête sortante porte le même nonce (x-nonce) — pattern
// documenté Next.js, cf. https://nextjs.org/docs/app/guides/content-security-policy.
//
// Origines externes réellement chargées par le navigateur (vérifié en build
// de production sur la page résultats, carte + pins MapLibre) :
// - tuiles IGN (components/CarteCandidats.tsx), via fetch/XHR MapLibre ->
//   connect-src ET img-src (texture WebGL).
// - API Supabase appelée côté navigateur (lib/supabase-browser.ts, /login).
// style-src garde 'unsafe-inline' : les marqueurs MapLibre (élément custom,
// cf. createMarkerElement() dans CarteCandidats.tsx) sont positionnés par des
// styles posés en JS (element.style.*), qui tombent sous CSP comme de
// l'inline — pas de nonce praticable ici (généré par la lib, pas par nous).
// Vérification anti-robots à la connexion (Cloudflare Turnstile, lib/turnstile.ts) : script, cadre du widget et appels du widget,
// pour cette seule origine. Rien d'autre n'est élargi.
const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

export function buildCsp(nonce: string): string {
  const supabaseOrigin = (() => {
    try {
      return process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin : '';
    } catch {
      return '';
    }
  })();

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${TURNSTILE_ORIGIN}`,
    `frame-src 'self' ${TURNSTILE_ORIGIN}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    // blob: = aperçu LOCAL de la capture d'écran (URL d'objet, jamais envoyée).
    "img-src 'self' blob: data: https://data.geopf.fr",
    // Worker OCR (Tesseract.js) auto-hébergé dans /ocr/v1/. Sous 'strict-dynamic',
    // 'self' est ignoré dans script-src : sans cette directive le worker serait bloqué.
    // blob: : MapLibre crée son worker à partir d'une URL blob: (constaté sur la carte en production). child-src
    // reprend la même règle pour les anciens Safari, qui ne connaissent pas encore worker-src.
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    `connect-src 'self' https://data.geopf.fr ${TURNSTILE_ORIGIN}${supabaseOrigin ? ` ${supabaseOrigin}` : ''}`,
  ].join('; ');
}
