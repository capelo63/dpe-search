/**
 * Nom de l'en-tête CSP à poser selon l'environnement : bloquant en production, en simple observation
 * (Report-Only, sans endpoint : les violations s'affichent dans la console du navigateur) sur les previews Vercel,
 * aucun en développement (le HMR de `next dev` est incompatible avec cette CSP, voir plus bas).
 */
export function cspHeaderName(nodeEnv: string | undefined, vercelEnv: string | undefined): string | null {
  if (nodeEnv !== 'production') return null;
  return vercelEnv === 'preview' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';
}
