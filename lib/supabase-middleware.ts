import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { cspHeaderName } from '@/lib/csp-mode';
import { isPublicPath, shouldFailClosed } from '@/lib/public-paths';
import { SUPABASE_COOKIE_OPTIONS } from '@/lib/cookie-options';
import { isCrossOrigin, needsOriginCheck } from '@/lib/request-origin';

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
function buildCsp(nonce: string): string {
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
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    // blob: = aperçu LOCAL de la capture d'écran (URL d'objet, jamais envoyée).
    "img-src 'self' blob: data: https://data.geopf.fr",
    // Worker OCR (Tesseract.js) auto-hébergé dans /ocr/v1/. Sous 'strict-dynamic',
    // 'self' est ignoré dans script-src : sans cette directive le worker serait bloqué.
    "worker-src 'self'",
    `connect-src 'self' https://data.geopf.fr${supabaseOrigin ? ` ${supabaseOrigin}` : ''}`,
  ].join('; ');
}

/**
 * Pattern officiel Supabase pour Next.js middleware : rafraîchit la session
 * (cookies signés) à chaque requête, puis protège les routes applicatives en
 * redirigeant vers /login si pas de session. Voir middleware.ts (racine)
 * pour le point d'entrée Next.js, docs/auth-setup.md pour la configuration
 * Supabase dashboard associée.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  // Contrôle d'origine des POST sensibles (anti-CSRF) : Origin présent et d'un autre hôte → 403 ; absent → on laisse passer.
  if (needsOriginCheck(request.method, request.nextUrl.pathname)) {
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
    if (isCrossOrigin(request.headers.get('origin'), host)) {
      return NextResponse.json({ error: 'Origine de la requête refusée', code: 'origine' }, { status: 403 });
    }
  }

  // CSP seulement en production : `next dev` (Fast Refresh/HMR) injecte ses
  // propres scripts inline et un client WebSocket que cette CSP stricte
  // bloque entièrement (testé : avec elle active, aucun JS client ne
  // s'exécute en dev, y compris les tests Playwright qui tournent sur
  // `next dev`, cf. docs/testing-conventions.md). Aucune perte de sécurité
  // réelle : le dev local n'est jamais exposé publiquement.
  const cspName = cspHeaderName(process.env.NODE_ENV, process.env.VERCEL_ENV);
  const nonce = crypto.randomUUID().replace(/-/g, '');
  const csp = cspName ? buildCsp(nonce) : null;

  // x-pathname : relayé dans les headers de la requête (pas juste la
  // réponse) pour que les Server Components en aval (ex. AppHeader, qui n'a
  // pas accès au pathname autrement depuis un layout partagé) puissent le
  // lire via `headers()` de next/headers. x-nonce : idem, lu par Next.js
  // lui-même pour appliquer le nonce à ses propres scripts.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-pathname', request.nextUrl.pathname);
  if (csp) {
    requestHeaders.set('x-nonce', nonce);
    // Next.js lit le nonce dans cet en-tête de requête (Content-Security-Policy ou sa variante Report-Only).
    requestHeaders.set(cspName!, csp);
  }

  function withCsp(res: NextResponse): NextResponse {
    if (csp) res.headers.set(cspName!, csp);
    return res;
  }

  let response = withCsp(NextResponse.next({ request: { headers: requestHeaders } }));

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    // Configuration Supabase absente : impossible de vérifier une session. En production (et en preview), les
    // chemins non publics sont refusés (503) plutôt qu'ouverts ; les pages publiques restent servies.
    // Seul `next dev` (session de développement sans Supabase, voir .env.example) laisse tout passer.
    if (shouldFailClosed(process.env.NODE_ENV, request.nextUrl.pathname, request.nextUrl.search)) {
      return withCsp(
        new NextResponse('Service momentanément indisponible.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '60' } })
      );
    }
    return response;
  }

  const supabase = createServerClient(url, anonKey, {
    cookieOptions: SUPABASE_COOKIE_OPTIONS,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = withCsp(NextResponse.next({ request: { headers: requestHeaders } }));
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // getUser() (pas getSession()) : revalide le JWT auprès de Supabase plutôt
  // que de faire confiance au cookie tel quel — recommandation officielle
  // pour du code qui décide d'un accès.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && !isPublicPath(request.nextUrl.pathname, request.nextUrl.search)) {
    const redirectUrl = new URL('/login', request.url);
    redirectUrl.searchParams.set('next', request.nextUrl.pathname + request.nextUrl.search);
    return withCsp(NextResponse.redirect(redirectUrl));
  }

  return response;
}
