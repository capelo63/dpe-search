import { CORPS_MAX } from '@/lib/bornes';
import { lireCorpsJson } from '@/lib/corps-requete';
import { CONTACT_MIN_FILL_MS, validateContact } from '@/lib/contact';
import { clientIp, ipAllows } from '@/lib/contact-guard';
import { brevoConfigured, sendContactMail } from '@/lib/contact-send';
import { dailyCapReached, quotaConfigured, recordSent, sentLast24h } from '@/lib/contact-quota';
import { LEGAL } from '@/lib/legal';

export const maxDuration = 30;

/**
 * Formulaire de contact : le message part par e-mail (Brevo), rien n'est stocké. Ordre des contrôles :
 *  1. champ piège (honeypot) rempli : réponse « envoyé » sans rien envoyer (le robot n'apprend rien) ;
 *  2. délai minimum de remplissage (3 s) ; 3. validation du format et des longueurs ;
 *  4. limite par adresse IP (5 par heure, compteur en mémoire : appoint) ;
 *  5. service configuré (BREVO_API_KEY, compteur) ; 6. plafond global (30 par 24 h, en base) ; 7. envoi.
 * Le contenu du message et l'adresse e-mail ne sont JAMAIS journalisés : seuls des codes d'erreur le sont.
 * Réponses : { ok: true } ou { error: <code>, message } ; le client affiche son propre texte selon le code.
 */
const fallback = `Écris-nous directement à ${LEGAL.contact}.`;
const fail = (status: number, error: string, message: string, extra: Record<string, unknown> = {}) =>
  Response.json({ error, message, ...extra }, { status });

export async function POST(request: Request) {
  const corps = await lireCorpsJson(request, CORPS_MAX.contact);
  if (corps.tropGros) return fail(413, 'invalid', 'Requête trop volumineuse.');
  const body = corps.json as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return fail(400, 'invalid', 'Requête invalide.');

  // 1. Honeypot : un humain ne voit pas ce champ. On répond comme si tout s'était bien passé.
  if (typeof body.website === 'string' && body.website.trim() !== '') return Response.json({ ok: true });

  // 2. Délai minimum entre l'affichage du formulaire et l'envoi.
  const shownAt = typeof body.shownAt === 'number' ? body.shownAt : Number.NaN;
  if (!Number.isFinite(shownAt) || Date.now() - shownAt < CONTACT_MIN_FILL_MS) {
    return fail(400, 'too_fast', 'Envoi trop rapide : réessaie dans quelques secondes.');
  }

  // 3. Validation (format de l'e-mail, sujet de la liste, longueur du message).
  const parsed = validateContact(body);
  if (!parsed.ok) return fail(400, 'invalid', 'Vérifie les champs du formulaire.', { fields: parsed.errors });

  // 4. Limite par adresse IP.
  if (!ipAllows(clientIp(request.headers))) {
    return fail(429, 'rate_limited', `Trop d'envois depuis cette adresse. ${fallback}`);
  }

  // 5. Service configuré : sans clé Brevo ou sans compteur, on n'envoie rien.
  if (!brevoConfigured() || !quotaConfigured()) {
    console.warn('[api/contact] service non configuré (BREVO_API_KEY ou SUPABASE_SERVICE_ROLE_KEY manquante)');
    return fail(503, 'unavailable', `Le formulaire est momentanément indisponible. ${fallback}`);
  }

  // 6. Plafond global. Compteur illisible : on refuse (échec fermé), le quota Brevo prime.
  const sent = await sentLast24h();
  if (sent === null) {
    console.warn('[api/contact] compteur d\'envois illisible : envoi refusé');
    return fail(503, 'unavailable', `Le formulaire est momentanément indisponible. ${fallback}`);
  }
  if (dailyCapReached(sent)) return fail(429, 'daily_cap', `Le formulaire a atteint son plafond d'envois du jour. ${fallback}`);

  // 7. Envoi, puis enregistrement de la date (rien d'autre).
  try {
    await sendContactMail(parsed.value);
  } catch (err) {
    const status = (err as { status?: number | null }).status ?? null;
    console.warn(`[api/contact] envoi refusé par le prestataire (statut ${status ?? 'réseau'})`);
    return fail(502, 'send_failed', `Le message n'a pas pu être envoyé. ${fallback}`);
  }
  if (!(await recordSent())) console.warn("[api/contact] envoi réussi mais compteur non mis à jour");
  return Response.json({ ok: true });
}
