import { z } from 'zod';
import { COPY } from '@/lib/copy';
import { NOMBRE_SAISI_MAX } from '@/lib/bornes';

/**
 * Messages en français pour les refus du schéma qui n'en ont pas (zod répond sinon en anglais). Passé à `safeParse` :
 * les messages écrits dans le schéma restent prioritaires.
 */
export const erreursSaisie: z.ZodErrorMap = (issue, ctx) => {
  const E = COPY.saisie;
  const champ = issue.path[0];
  const message = (() => {
    if (champ === 'listingUrl') return E.lien;
    switch (issue.code) {
      case z.ZodIssueCode.invalid_type:
        if (typeof ctx.data === 'string' && ctx.data.length > NOMBRE_SAISI_MAX) return E.nombreTropLong;
        if (issue.expected === 'integer') return E.entier;
        return issue.expected === 'number' ? E.nombre : E.defaut;
      case z.ZodIssueCode.too_small:
        return issue.type === 'number' ? E.minimum(Number(issue.minimum), !issue.inclusive) : E.defaut;
      case z.ZodIssueCode.too_big:
        return issue.type === 'number' ? E.maximum(Number(issue.maximum)) : E.defaut;
      default:
        return E.defaut;
    }
  })();
  return { message };
};

/**
 * Texte à afficher pour une erreur d'appel à l'API. Les erreurs levées par nos écrans portent déjà un message en français ;
 * un réseau coupé (TypeError) ou une réponse qui n'est pas du JSON (SyntaxError) donne un message technique en anglais.
 */
export function messageAffichable(err: unknown): string {
  return err instanceof Error && !(err instanceof TypeError) && !(err instanceof SyntaxError) ? err.message : COPY.reseau;
}
