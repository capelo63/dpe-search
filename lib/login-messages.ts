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
} as const satisfies Record<string, string>;

export type LoginMessageKey = keyof typeof LOGIN_MESSAGES;

/** `null` si `key` est absente ou ne correspond à aucun message connu. */
export function resolveLoginMessage(key: string | null): string | null {
  if (key != null && Object.prototype.hasOwnProperty.call(LOGIN_MESSAGES, key)) {
    return LOGIN_MESSAGES[key as LoginMessageKey];
  }
  return null;
}
