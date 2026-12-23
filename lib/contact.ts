// Formulaire de contact : constantes et validation, partagées par le formulaire (navigateur) et la route
// POST /api/contact (serveur). Aucun contenu de message n'est jamais journalisé, ni ici ni dans la route.

export const CONTACT_SUBJECTS = ['Question', 'Problème technique', 'Mes données personnelles', 'Autre'] as const;
export type ContactSubject = (typeof CONTACT_SUBJECTS)[number];

export const CONTACT_MESSAGE_MAX = 2000;
export const CONTACT_EMAIL_MAX = 254;
/** Délai minimum entre l'affichage du formulaire et l'envoi (anti-robot). */
export const CONTACT_MIN_FILL_MS = 3000;
/** Envois par adresse IP et par heure (compteur en mémoire de l'instance : protection d'appoint, cf. docs/contact-form.md). */
export const CONTACT_IP_LIMIT = 5;
export const CONTACT_IP_WINDOW_MS = 60 * 60 * 1000;
/** Plafond global d'envois par 24 h glissantes : protège le quota Brevo, partagé avec les e-mails de connexion. */
export const CONTACT_DAILY_CAP = 30;

/** Nombre de caractères tel que le compte le formulaire (points de code : un emoji compte pour un). */
export const countChars = (s: string): number => Array.from(s).length;

const EMAIL_RE = /^[^\s@<>"',;:()[\]\\]+@[^\s@<>"',;:()[\]\\]+\.[^\s@<>"',;:()[\]\\]+$/;
export const isValidEmail = (s: string): boolean => s.length <= CONTACT_EMAIL_MAX && EMAIL_RE.test(s);

export type ContactInput = { email: string; subject: ContactSubject; message: string };
export type ContactFieldErrors = Partial<Record<'email' | 'subject' | 'message', string>>;

/** Valide et normalise (espaces de bord retirés) ; ne modifie jamais le texte du message au-delà du trim. */
export function validateContact(raw: { email?: unknown; subject?: unknown; message?: unknown }):
  | { ok: true; value: ContactInput }
  | { ok: false; errors: ContactFieldErrors } {
  const errors: ContactFieldErrors = {};
  const email = typeof raw.email === 'string' ? raw.email.trim() : '';
  const message = typeof raw.message === 'string' ? raw.message.trim() : '';
  const subject = raw.subject;
  if (!email) errors.email = 'empty';
  else if (!isValidEmail(email)) errors.email = 'invalid';
  if (typeof subject !== 'string' || !(CONTACT_SUBJECTS as readonly string[]).includes(subject)) errors.subject = 'invalid';
  if (!message) errors.message = 'empty';
  // `length` d'abord : au-delà de deux unités par caractère permis, inutile de découper la chaîne pour compter.
  else if (message.length > CONTACT_MESSAGE_MAX * 2 || countChars(message) > CONTACT_MESSAGE_MAX) errors.message = 'too_long';
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { email, subject: subject as ContactSubject, message } };
}
