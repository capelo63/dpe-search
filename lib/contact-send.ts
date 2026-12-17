import { LEGAL } from '@/lib/legal';
import type { ContactInput } from '@/lib/contact';

// Envoi du message par l'API transactionnelle Brevo (https://developers.brevo.com/reference/sendtransacemail).
// Clé : BREVO_API_KEY (variable d'environnement serveur, jamais NEXT_PUBLIC_). Expéditeur : BREVO_SENDER_EMAIL
// (adresse validée dans Brevo ; contact@whereislebien.fr par défaut). Destinataire : la boîte de contact.
// Le message part en TEXTE BRUT (textContent, jamais htmlContent) : aucune interprétation HTML.
// Rien du message n'est journalisé : une erreur ne remonte que son statut HTTP.

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

export const brevoConfigured = (): boolean => Boolean(process.env.BREVO_API_KEY?.trim());

export class ContactSendError extends Error {
  constructor(public readonly status: number | null) {
    super(status ? `Brevo ${status}` : 'Brevo injoignable');
    this.name = 'ContactSendError';
  }
}

/** Retire les sauts de ligne et caractères de contrôle d'une valeur placée dans un en-tête (sujet). */
const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();

export async function sendContactMail(input: ContactInput): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  if (!apiKey) throw new ContactSendError(null);
  const sender = process.env.BREVO_SENDER_EMAIL?.trim() || LEGAL.contact;
  let res: Response;
  try {
    res = await fetch(BREVO_URL, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: LEGAL.siteName, email: sender },
        to: [{ email: LEGAL.contact }],
        replyTo: { email: input.email },
        subject: oneLine(`[Contact] ${input.subject}`),
        textContent: `Sujet : ${input.subject}\nDe : ${input.email}\n\n${input.message}`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ContactSendError(null); // réseau ou délai : on ne remonte pas le message d'erreur
  }
  if (!res.ok) throw new ContactSendError(res.status);
}
