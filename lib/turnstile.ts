// Cloudflare Turnstile (mode Managed) : obtention d'un jeton anti-robots pour la demande d'e-mail de connexion.
// Le site ne fait qu'obtenir un jeton et l'envoyer à Supabase Auth, qui le vérifie (réglage côté Supabase, docs/captcha.md).
// Aucune clé secrète dans ce dépôt : seule la clé de SITE, publique, est lue (NEXT_PUBLIC_TURNSTILE_SITE_KEY ; vide = pas de captcha).
//
// Interface volontairement réduite (chargement du script, rendu, jeton, réinitialisation) : les tests remplacent le script officiel
// par un script simulé (page.route) qui définit `window.turnstile`, sans aucun accès réseau à Cloudflare.

export const TURNSTILE_SITE_KEY: string = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '';
export const turnstileEnabled = (siteKey: string = TURNSTILE_SITE_KEY): boolean => siteKey !== '';

export const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const LOAD_TIMEOUT_MS = 15_000;

export type TurnstileRenderOptions = {
  sitekey: string;
  appearance: 'interaction-only';
  language: 'fr';
  theme: 'light';
  'refresh-expired': 'manual';
  /** Usage du jeton, vérifié par notre serveur (recherche sans compte). La connexion n'en pose pas. */
  action?: string;
  callback: (token: string) => void;
  'error-callback': () => boolean | void;
  'expired-callback': () => void;
  'timeout-callback': () => void;
};

export type TurnstileApi = {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string | undefined;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

/** Nonce de la page (CSP) : repris d'un script déjà autorisé (Next.js pose le nonce sur ses propres scripts). */
function pageNonce(): string {
  const withNonce = document.querySelector<HTMLScriptElement>('script[nonce]');
  return withNonce?.nonce || withNonce?.getAttribute('nonce') || '';
}

/** Charge le script officiel UNE seule fois (promesse partagée). En cas d'échec la promesse est oubliée : un nouvel essai est possible. */
export function loadTurnstile(): Promise<TurnstileApi> {
  if (typeof window === 'undefined') return Promise.reject(new Error('navigateur requis'));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      loading = null;
      reject(new Error('turnstile indisponible'));
    };
    const timer = setTimeout(fail, LOAD_TIMEOUT_MS);
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    const nonce = pageNonce();
    if (nonce) script.nonce = nonce;
    script.onload = () => {
      clearTimeout(timer);
      if (window.turnstile) resolve(window.turnstile);
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return loading;
}

export type TurnstileCallbacks = { onToken: (token: string) => void; onError: () => void; onExpire: () => void };
export type TurnstileWidget = { reset: () => void; remove: () => void };

/** Rend le widget (vérification démarrée aussitôt, rien de visible sauf interaction nécessaire). Rejette si le script est indisponible. */
export async function renderTurnstile(container: HTMLElement, siteKey: string, cb: TurnstileCallbacks, action?: string): Promise<TurnstileWidget> {
  const api = await loadTurnstile();
  const widgetId = api.render(container, {
    sitekey: siteKey,
    ...(action ? { action } : {}),
    appearance: 'interaction-only',
    language: 'fr',
    theme: 'light',
    'refresh-expired': 'manual', // l'expiration est traitée par nous : renouvellement silencieux
    callback: cb.onToken,
    'error-callback': () => {
      cb.onError();
      return true; // erreur prise en charge : pas d'affichage d'erreur par Cloudflare
    },
    'expired-callback': cb.onExpire,
    'timeout-callback': cb.onExpire, // interaction restée sans réponse : on repart sur un jeton neuf
  });
  return {
    reset: () => api.reset(widgetId),
    remove: () => api.remove(widgetId),
  };
}
