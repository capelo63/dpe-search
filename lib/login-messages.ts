import { COPY } from '@/lib/copy';
import { AUTH_CODE_ENABLED } from '@/lib/auth-flags';

/**
 * Messages affichables sur /login (ex. "connecte-toi pour lancer ta
 * recherche" quand HomeHero redirige un visiteur déconnecté). Jamais le
 * texte brut d'un paramètre d'URL : ça laisserait n'importe qui faire
 * afficher le texte de son choix sur la page de connexion, à des fins de
 * phishing. Le paramètre `message` ne porte donc qu'une clé connue ;
 * le texte réellement affiché est toujours celui défini ici, jamais
 * l'entrée de l'utilisateur.
 */
const LOGIN_MESSAGES = {
  'connexion-requise': 'Connecte-toi pour lancer ta recherche',
  'compte-relance': 'Entre ton e-mail pour créer ton compte gratuit (ou te connecter) : ta recherche sera relancée.',
  // Clés internes (jamais lues depuis l'URL par le flux normal, mais
  // résolues par la même liste blanche que les autres) : erreurs d'envoi.
  'limite-envoi': COPY.login.rateLimited,
  'envoi-impossible': COPY.login.sendFailed,
  'lien-autre-navigateur': COPY.login.otherBrowser,
  'lien-autre-navigateur-sans-code': COPY.login.otherBrowserNoCode,
  'code-invalide': COPY.login.codeInvalid,
  'captcha': COPY.login.captchaFailed,
  'adresse-non-acceptee': COPY.adresseNonAcceptee,
} as const satisfies Record<string, string>;

export type LoginMessageKey = keyof typeof LOGIN_MESSAGES;

/** `null` si `key` est absente ou ne correspond à aucun message connu. */
export function resolveLoginMessage(key: string | null): string | null {
  if (key != null && Object.prototype.hasOwnProperty.call(LOGIN_MESSAGES, key)) {
    return LOGIN_MESSAGES[key as LoginMessageKey];
  }
  return null;
}

/**
 * Clé de message pour une erreur d'envoi du lien magique. Supabase renvoie
 * un statut 429 (code `over_email_send_rate_limit`, ou `over_request_rate_limit`
 * selon la limite atteinte) quand on redemande un lien trop vite ; tout le
 * reste (réseau coupé, serveur indisponible…) retombe sur le message
 * générique — jamais le texte technique de l'erreur.
 */
export function sendErrorMessageKey(err: unknown): LoginMessageKey {
  const e = err as { status?: number; code?: string; message?: string } | null;
  // Vérification anti-robots refusée par Supabase (code `captcha_failed`) : message dédié, le widget est relancé.
  if (e?.code === 'captcha_failed' || (typeof e?.message === 'string' && /captcha/i.test(e.message))) return 'captcha';
  if (
    e?.status === 429 ||
    e?.code === 'over_email_send_rate_limit' ||
    e?.code === 'over_request_rate_limit'
  ) {
    return 'limite-envoi';
  }
  return 'envoi-impossible';
}

/**
 * Paramètre `error` de /login (posé par /auth/callback quand l'échange du code PKCE échoue,
 * typiquement : lien ouvert dans un autre navigateur que celui de la demande). Seule la valeur
 * exacte « callback » est reconnue ; tout le reste est ignoré (jamais de texte libre).
 */
export function loginErrorMessageKey(error: string | null): LoginMessageKey | null {
  if (error !== 'callback') return null;
  return AUTH_CODE_ENABLED ? 'lien-autre-navigateur' : 'lien-autre-navigateur-sans-code';
}
