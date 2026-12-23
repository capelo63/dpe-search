import { NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { apiError, logServerError } from '@/lib/api-error';
import { z } from 'zod';
import { lireModifications, lireQuotaRecherches } from '@/lib/quota';
import { cleQuotaRecherches } from '@/lib/quota-email';
import { signatureRecherche } from '@/lib/signature-recherche';
import { MODIFICATIONS_GRATUITES_PAR_MOIS } from '@/lib/limites';

// Paramètres facultatifs : si l'un d'eux est fourni, `conso` et une zone (`communes` ou `toutMarseille`) le sont aussi. Bornes strictes.
const nombre = z.string().regex(/^\d{1,5}([.,]\d{1,2})?$/, 'nombre invalide').transform((v) => Number(v.replace(',', '.')));
const paramsSchema = z
  .object({
    type: z.enum(['maison', 'appartement']).optional(),
    conso: nombre.optional(),
    ges: nombre.optional(),
    communes: z
      .string()
      .max(200)
      .transform((v) => (v === '' ? [] : v.split(',')))
      .pipe(z.array(z.string().regex(/^\d{5}$/, 'code postal invalide')).max(30))
      .optional(),
    toutMarseille: z.enum(['1', '0']).optional(),
  })
  .strict()
  .refine((p) => p.conso !== undefined, { message: 'conso requise', path: ['conso'] })
  .refine((p) => (p.communes?.length ?? 0) > 0 || p.toutMarseille === '1', { message: 'zone requise', path: ['communes'] });

/**
 * Recherches gratuites du mois pour le compte connecté : { recherches: { utilisees, limite, restantes, renouvellement } }.
 * Lecture seule. Aucune information sur les compteurs globaux (BDNB). Session requise (401 sinon) ; compteur illisible : 503.
 * Pas de contrôle d'origine : requête GET, sans effet.
 */
export async function GET(request: Request) {
  let supabase;
  try {
    supabase = await getSupabaseServerClient();
  } catch (err) {
    logServerError('api/quota', err);
    return apiError('indisponible', 500);
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return apiError('authentification', 401);

  // Paramètres de requête : coût d'une relance avec ces critères (lecture seule : n'écrit rien, ne consomme rien).
  const brut = Object.fromEntries(new URL(request.url).searchParams.entries());
  const avecCritere = Object.keys(brut).length > 0;
  let critere: z.infer<typeof paramsSchema> | null = null;
  if (avecCritere) {
    const parsed = paramsSchema.safeParse(brut);
    if (!parsed.success) return apiError('validation', 400);
    critere = parsed.data;
  }

  const recherches = await lireQuotaRecherches(await cleQuotaRecherches(user));
  if (!recherches) return apiError('indisponible', 503);
  if (!critere) return NextResponse.json({ recherches }, { headers: { 'Cache-Control': 'no-store' } });

  const signature = signatureRecherche({
    typeBien: critere.type ?? null,
    consoEp: critere.conso as number,
    emissionGes: critere.ges ?? null,
    codesPostaux: critere.communes ?? [],
    chercherToutMarseille: critere.toutMarseille === '1',
  });
  const etat = await lireModifications(user.id, signature);
  if (!etat) return apiError('indisponible', 503);
  const gratuite = etat.marqueur && etat.restantes > 0;
  return NextResponse.json(
    { recherches, cout: gratuite ? 0 : 1, modificationsGratuitesRestantes: Math.min(MODIFICATIONS_GRATUITES_PAR_MOIS, etat.restantes) },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
