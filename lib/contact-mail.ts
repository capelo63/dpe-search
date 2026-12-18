import { LEGAL } from '@/lib/legal';
import type { ContactInput } from '@/lib/contact';

// Courrier reçu sur la boîte de contact : une version HTML sobre et une version texte (Brevo : htmlContent + textContent).
// TOUT ce que le visiteur a saisi (e-mail, sujet, message) est échappé avant d'entrer dans le HTML : aucune injection
// possible. Rien de plus que ce qui est déjà envoyé : ni adresse IP, ni autre donnée. Aucune journalisation du contenu.

const HEADLINE = `Nouveau message depuis le formulaire de contact de ${LEGAL.siteName}`;
const HELP = 'Réponds directement à cet e-mail : ta réponse partira vers le visiteur.';

/** Échappe le texte pour le HTML (contenu et valeurs d'attribut entre guillemets). */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Date et heure à Paris, ex. « vendredi 18 décembre 2026 à 14:30 ». */
export function parisDateTime(now: Date): string {
  return new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'full', timeStyle: 'short' }).format(now);
}

/** Retire les sauts de ligne et caractères de contrôle d'une valeur placée dans un en-tête (sujet). */
const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();

const normalizeNewlines = (s: string) => s.replace(/\r\n?/g, '\n');

export function buildContactMail(input: ContactInput, now: Date = new Date()): { subject: string; html: string; text: string } {
  const when = parisDateTime(now);
  const email = escapeHtml(input.email);
  const subject = escapeHtml(input.subject);
  // Retours à la ligne conservés (<br>) ; le texte est échappé AVANT d'insérer les <br>.
  const message = escapeHtml(normalizeNewlines(input.message)).replace(/\n/g, '<br>');

  const label = 'margin:0 0 2px;font-size:12px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#6b7280';
  const value = 'margin:0 0 16px;font-size:16px;color:#111827';
  const html = [
    '<!DOCTYPE html>',
    '<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>',
    '<body style="margin:0;padding:0;background:#f3f4f6">',
    '<div style="max-width:600px;margin:0 auto;padding:16px;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Arial,sans-serif;line-height:1.5">',
    `<h1 style="margin:0 0 16px;font-size:18px;color:#111827">${escapeHtml(HEADLINE)}</h1>`,
    '<div style="background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;padding:16px">',
    `<p style="${label}">Sujet</p><p style="${value}">${subject}</p>`,
    `<p style="${label}">E-mail du visiteur</p><p style="${value}"><a href="mailto:${email}" style="color:#2563eb">${email}</a></p>`,
    `<p style="${label}">Date et heure (Paris)</p><p style="${value}">${escapeHtml(when)}</p>`,
    `<p style="${label}">Message</p>`,
    `<div style="margin:0;padding:12px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;font-size:16px;color:#111827;word-wrap:break-word;overflow-wrap:anywhere">${message}</div>`,
    '</div>',
    `<p style="margin:16px 0 0;font-size:14px;color:#4b5563">${escapeHtml(HELP)}</p>`,
    '</div></body></html>',
  ].join('\n');

  const text = [
    HEADLINE,
    '',
    `Sujet : ${input.subject}`,
    `E-mail du visiteur : ${input.email}`,
    `Date et heure (Paris) : ${when}`,
    '',
    'Message :',
    normalizeNewlines(input.message),
    '',
    HELP,
  ].join('\n');

  return { subject: oneLine(`[Contact] ${input.subject}`), html, text };
}
